"""Test doubles for the orchestrator ports (test support, not exported).

FAKES, labeled as such: none of these runs SUMO, DynamoDB or S3. ``RecordingToolRunner`` delegates
to a real runner and only records calls, so a SUMO result obtained through it is still a real
result. The blocking and exiting runners simulate a tool that overruns its deadline or fails; they
produce no output. ``InMemoryStore`` and ``InMemoryBlobs`` model the documented semantics of the
Projects_Table and Artifact_Bucket calls the builder uses (conditional writes, ``If-None-Match``,
all-or-nothing transactions); they are not evidence of AWS behavior.
"""

from __future__ import annotations

import copy
import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from ulid import ULID

from simtj_demand.aws_store import project_pk
from simtj_demand.errors import BuilderError
from simtj_demand.logging import ALLOWED_FIELDS, LEVELS, MESSAGES
from simtj_demand.ports import REMOVE, AlreadyExists, PublishResult, StatusUpdate
from simtj_demand.sumo_tools import Tool, ToolRunner


@dataclass
class RecordingToolRunner:
    """Records every call; delegates to ``inner`` (real tools) when given, else does nothing."""

    inner: ToolRunner | None = None
    calls: list[tuple[str, tuple[str, ...]]] = field(default_factory=list)

    def run(self, tool: Tool, args: Sequence[str], *, cwd: Path, deadline: float) -> None:
        self.calls.append((tool, tuple(args)))
        if self.inner is not None:
            self.inner.run(tool, args, cwd=cwd, deadline=deadline)


class BlockingToolRunner:
    """FAKE: behaves as a tool that never finishes before its deadline (DEMAND_BUILD_TIMEOUT)."""

    def __init__(self) -> None:
        self.calls = 0

    def run(self, tool: Tool, args: Sequence[str], *, cwd: Path, deadline: float) -> None:
        self.calls += 1
        raise BuilderError("DEMAND_BUILD_TIMEOUT")


class ExitingToolRunner:
    """FAKE: behaves as a tool that exits non-zero (DEMAND_TOOL_FAILED)."""

    def __init__(self) -> None:
        self.calls = 0

    def run(self, tool: Tool, args: Sequence[str], *, cwd: Path, deadline: float) -> None:
        self.calls += 1
        raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": tool})


class StoreError(Exception):
    """FAKE: an injected or unmodelled Projects_Table failure (not a condition failure)."""


class InMemoryStore:
    """FAKE Projects_Table (``Store`` port).

    Models: conditional ``PutItem`` (``attribute_not_exists(PK)``), ``UpdateItem`` with ``SET`` only
    and ``status IN (:sources)`` (a ``REMOVE`` marker is rejected), and ``TransactWriteItems`` with
    all-or-nothing semantics over four entries (pointer, claim, Demand_Build update, and the
    ``PROJECT#<id>`` / ``META`` ConditionCheck). Items are deep-copied in and out, so a caller
    cannot mutate the table through a returned dict.
    """

    PUBLISH_ENTRIES = ("pointer", "claim", "build", "project")

    def __init__(self) -> None:
        self.items: dict[tuple[str, str], dict[str, Any]] = {}
        self.calls: list[str] = []
        self.last_cancellations: list[PublishResult | None] = []
        self.before_transact: Callable[[InMemoryStore], None] | None = None
        self._injected: dict[str, list[Exception]] = {}

    # --- test support -----------------------------------------------------------------
    def seed(self, item: dict[str, Any]) -> None:
        """Insert or replace an item, as test setup (no condition)."""
        self.items[(item["PK"], item["SK"])] = copy.deepcopy(item)

    def inject(self, operation: str, error: Exception, *, times: int = 1) -> None:
        """The next ``times`` calls of ``operation`` raise ``error`` before changing anything."""
        self._injected.setdefault(operation, []).extend([error] * times)

    def _check_injected(self, operation: str) -> None:
        queue = self._injected.get(operation)
        if queue:
            raise queue.pop(0)

    def keys_with_prefix(self, sk_prefix: str) -> list[tuple[str, str]]:
        return sorted(k for k in self.items if k[1].startswith(sk_prefix))

    # --- Store port -------------------------------------------------------------------
    def get_item(self, pk: str, sk: str) -> dict[str, Any] | None:
        self.calls.append("get_item")
        self._check_injected("get_item")
        item = self.items.get((pk, sk))
        return copy.deepcopy(item) if item is not None else None

    def update_status(
        self, pk: str, sk: str, to: str, sources: Sequence[str], set_: dict[str, Any]
    ) -> bool:
        self.calls.append("update_status")
        self._check_injected("update_status")
        if any(value is REMOVE for value in set_.values()):
            raise ValueError("REMOVE is not allowed: Demand_Build writes use SET only")
        if {"PK", "SK", "ProjectItemsPK"} & set(set_):
            raise ValueError("key attributes cannot be set")
        item = self.items.get((pk, sk))
        if item is None or item.get("status") not in sources:
            return False
        item.update(copy.deepcopy(set_))
        item["status"] = to
        return True

    def swap_attribute(
        self, pk: str, sk: str, name: str, expected: dict[str, Any], new: dict[str, Any]
    ) -> bool:
        self.calls.append("swap_attribute")
        self._check_injected("swap_attribute")
        item = self.items.get((pk, sk))
        if item is None or item.get(name) != expected:
            return False
        item[name] = copy.deepcopy(new)
        return True

    def put_if_absent(self, item: dict[str, Any]) -> bool:
        self.calls.append("put_if_absent")
        self._check_injected("put_if_absent")
        key = (item["PK"], item["SK"])
        if key in self.items:
            return False
        self.items[key] = copy.deepcopy(item)
        return True

    def transact_publish(
        self, pointer: dict[str, Any], claim: dict[str, Any], build_update: StatusUpdate
    ) -> PublishResult:
        self.calls.append("transact_publish")
        if self.before_transact is not None:
            self.before_transact(self)
        self._check_injected("transact_publish")
        project_id = pointer["projectId"]
        build = self.items.get((build_update.pk, build_update.sk))
        project = self.items.get((project_pk(project_id), "META"))
        cancelled: list[PublishResult | None] = [
            None,  # entry 0 (pointer): a collision is reported below, it has no PublishResult
            PublishResult.CLAIM_EXISTS if (claim["PK"], claim["SK"]) in self.items else None,
            PublishResult.BUILD_NOT_ACTIVE
            if build is None or build.get("status") not in build_update.sources
            else None,
            PublishResult.PROJECT_DELETING
            if project is not None and project.get("deleting") is True
            else None,
        ]
        pointer_collides = (pointer["PK"], pointer["SK"]) in self.items
        self.last_cancellations = cancelled
        if pointer_collides:
            raise StoreError("transaction cancelled: Demand_Pointer already exists")
        reasons = [r for r in cancelled if r is not None]
        if reasons:
            # All-or-nothing: nothing was written. Report the most restrictive reason first.
            for preferred in (
                PublishResult.PROJECT_DELETING,
                PublishResult.CLAIM_EXISTS,
                PublishResult.BUILD_NOT_ACTIVE,
            ):
                if preferred in reasons:
                    return preferred
        assert build is not None
        self.items[(pointer["PK"], pointer["SK"])] = copy.deepcopy(pointer)
        self.items[(claim["PK"], claim["SK"])] = copy.deepcopy(claim)
        build.update(copy.deepcopy(build_update.set_))
        build["status"] = build_update.to
        return PublishResult.PUBLISHED


class InMemoryBlobs:
    """FAKE Artifact_Bucket (``Blobs`` port) with ``If-None-Match: *`` semantics.

    ``read_log`` records every ``get`` key in order; ``write_log`` every successful upload and
    ``delete_log`` every successful delete. ``fail_get``, ``fail_put`` and ``fail_delete`` map a key
    to the exception raised for it (persistent until removed); ``fail_put`` fires before the object
    is stored, so a failed upload leaves nothing behind.
    """

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.content_types: dict[str, str] = {}
        self.read_log: list[str] = []
        self.write_log: list[str] = []
        self.delete_log: list[str] = []
        self.fail_get: dict[str, Exception] = {}
        self.fail_put: dict[str, Exception] = {}
        self.fail_delete: dict[str, Exception] = {}

    def seed(self, key: str, body: bytes, content_type: str = "application/json") -> None:
        self.objects[key] = bytes(body)
        self.content_types[key] = content_type

    def get(self, key: str) -> bytes:
        self.read_log.append(key)
        if key in self.fail_get:
            raise self.fail_get[key]
        if key not in self.objects:
            raise KeyError(key)
        return self.objects[key]

    def put_if_absent(self, key: str, body: bytes, content_type: str) -> None:
        if key in self.fail_put:
            raise self.fail_put[key]
        if key in self.objects:
            raise AlreadyExists(key)
        self.objects[key] = bytes(body)
        self.content_types[key] = content_type
        self.write_log.append(key)

    def delete(self, key: str) -> None:
        if key in self.fail_delete:
            raise self.fail_delete[key]
        self.objects.pop(key, None)
        self.content_types.pop(key, None)
        self.delete_log.append(key)

    def keys_with_prefix(self, prefix: str) -> list[str]:
        return sorted(k for k in self.objects if k.startswith(prefix))


class FakeClock:
    """FAKE ``Clock``: wall time and monotonic time advance only through ``advance``."""

    def __init__(self, start: str = "2026-11-08T00:00:00.000Z", monotonic: float = 1000.0) -> None:
        self._wall = datetime.strptime(start, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=UTC)
        self._monotonic = monotonic

    def now(self) -> str:
        return self._wall.strftime("%Y-%m-%dT%H:%M:%S.") + f"{self._wall.microsecond // 1000:03d}Z"

    def monotonic(self) -> float:
        return self._monotonic

    def advance(self, seconds: float) -> None:
        self._wall += timedelta(seconds=seconds)
        self._monotonic += seconds


class RecordingIdSource:
    """FAKE ``IdSource``: deterministic IDs, every call recorded.

    ``demand_revision_ids`` and ``correlation_ids`` may preset the values handed out; otherwise IDs
    derive from a counter (``demand-`` + lowercase ULID; a UUID v4 string).
    """

    def __init__(
        self,
        demand_revision_ids: Sequence[str] = (),
        correlation_ids: Sequence[str] = (),
    ) -> None:
        self._demand = list(demand_revision_ids)
        self._correlation = list(correlation_ids)
        self.calls: list[str] = []

    def new_demand_revision_id(self) -> str:
        self.calls.append("demand_revision_id")
        if self._demand:
            return self._demand.pop(0)
        n = self.calls.count("demand_revision_id")
        return "demand-" + str(ULID.from_int(n)).lower()

    def new_correlation_id(self) -> str:
        self.calls.append("correlation_id")
        if self._correlation:
            return self._correlation.pop(0)
        n = self.calls.count("correlation_id")
        return str(uuid.UUID(int=n, version=4))


@dataclass
class LogLine:
    level: str
    message: str
    fields: dict[str, Any]


class CapturingLogger:
    """FAKE ``Logger``: keeps every line and enforces the production catalogue and field set."""

    def __init__(self) -> None:
        self.lines: list[LogLine] = []

    def log(self, level: str, message: str, **fields: Any) -> None:
        if level not in LEVELS:
            raise ValueError(f"unknown log level: {level}")
        if message not in MESSAGES:
            raise ValueError(f"message not in catalogue: {message}")
        unknown = sorted(set(fields) - ALLOWED_FIELDS)
        if unknown:
            raise ValueError(f"unknown log field(s): {', '.join(unknown)}")
        self.lines.append(LogLine(level, message, dict(fields)))

    def messages(self) -> list[str]:
        return [line.message for line in self.lines]

    def of(self, message: str) -> list[LogLine]:
        return [line for line in self.lines if line.message == message]
