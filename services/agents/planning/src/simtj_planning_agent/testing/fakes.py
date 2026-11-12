"""In-memory FAKES for the Planning_API and Planning_Worker (test support, not exported).

Every class here is a FAKE: it implements a port of ``ports.py`` in memory so handler logic runs
with no AWS, Bedrock or network call. Nothing here is evidence of a cloud run (testing.md).
Seed helpers use the committed Zona Río fixture IDs and are read-only with respect to it.
"""

import copy
import logging
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from simtj_planning_agent.ports import (
    ArtifactExists,
    ArtifactMissing,
    ArtifactWriteFailed,
    Check,
    Cond,
    ConditionFailed,
    LimitsUnavailable,
    Put,
    StoreUnavailable,
    TransactionCancelled,
    Update,
    WorkerInvokeFailed,
    WriteEntry,
)

# Zona Río fixture identities (fixtures/zona-rio, geo-agent; read-only).
PROJECT_ID = "prj-fixture-zona-rio"
AREA_ID = "area-fixture-zona-rio"
NETWORK_REVISION_ID = "net-fixture-zona-rio-v1"
DEMAND_REVISION_ID = "demand-fixture-zona-rio-v1"
SCENARIO_ID = "scn-zona-rio-a"
VERSION_ID = "v000001"
CHECKED_FAILED = "ConditionalCheckFailed"


class FakeClock:
    """A settable instant. Default is a fixed UTC moment so tests are deterministic."""

    def __init__(self, start: datetime | None = None) -> None:
        self._now = start or datetime(2026, 11, 1, 12, 0, 0, tzinfo=UTC)

    def now(self) -> datetime:
        return self._now

    def set(self, moment: datetime) -> None:
        self._now = moment

    def advance(self, seconds: float) -> None:
        self._now = self._now + timedelta(seconds=seconds)


class SeqIdSource:
    """Sequential IDs that match the contract patterns (``req-``, ``prop-``, UUID)."""

    def __init__(self) -> None:
        self._n = {"request": 0, "correlation": 0, "proposal": 0}

    def _next(self, kind: str) -> int:
        self._n[kind] += 1
        return self._n[kind]

    def request_id(self) -> str:
        return f"req-{self._next('request'):026d}"  # 30 chars, like a ULID ID

    def correlation_id(self) -> str:
        return f"00000000-0000-4000-8000-{self._next('correlation'):012d}"

    def proposal_id(self) -> str:
        return f"prop-{self._next('proposal'):06d}"


# --------------------------------------------------------------------------- DynamoDB fake


def _evaluate(cond: Cond | None, item: Mapping[str, Any] | None) -> bool:
    if cond is None:
        return True
    present = item is not None
    match cond.kind:
        case "not_exists":
            return not present
        case "attr_eq":
            return present and item is not None and item.get(cond.attr or "") == cond.value
        case "attr_in":
            return present and item is not None and item.get(cond.attr or "") in cond.value
        case "counter_below":
            return not present or item is None or item.get("requestCount", 0) < cond.value
        case "not_exists_or_expired":
            return not present or item is None or item.get("expiresAt", 1 << 62) < cond.value
        case "project_not_deleting":
            return present and item is not None and item.get("deleting") is not True
    raise ValueError(cond.kind)


class InMemoryPlanningStore:
    """FAKE ``PlanningStore``: conditional writes, all-or-nothing transactions, lazy TTL.

    An item whose ``expiresAt`` (epoch seconds) is earlier than the clock counts as absent.
    ``before_transact`` runs just before each transaction is evaluated, so a test can make the
    world change between admission steps (for example, a project gaining ``deleting``).
    """

    def __init__(self, clock: FakeClock | None = None) -> None:
        self.clock = clock or FakeClock()
        self._items: dict[tuple[str, str], dict[str, Any]] = {}
        self.before_transact: Callable[[InMemoryPlanningStore], None] | None = None
        self.fail_next_write = False
        self.fail_reads = False
        self.write_log: list[str] = []

    # reads ------------------------------------------------------------------------------
    def _live(self, key: tuple[str, str]) -> dict[str, Any] | None:
        item = self._items.get(key)
        if item is None:
            return None
        expires = item.get("expiresAt")
        if isinstance(expires, int) and expires < int(self.clock.now().timestamp()):
            return None
        return item

    def get(self, pk: str, sk: str) -> dict[str, Any] | None:
        if self.fail_reads:
            raise StoreUnavailable("injected read failure")
        item = self._live((pk, sk))
        return None if item is None else copy.deepcopy(item)

    # single writes ----------------------------------------------------------------------
    def _guard_write(self) -> None:
        if self.fail_next_write:
            self.fail_next_write = False
            raise StoreUnavailable("injected write failure")

    def put(self, entry: Put) -> None:
        self._guard_write()
        key = (entry.item["PK"], entry.item["SK"])
        if not _evaluate(entry.condition, self._live(key)):
            raise ConditionFailed
        self._items[key] = copy.deepcopy(dict(entry.item))
        self.write_log.append(f"put {key[0]}")

    def _apply_update(self, entry: Update) -> None:
        key = (entry.key["PK"], entry.key["SK"])
        item = self._items.setdefault(key, {"PK": key[0], "SK": key[1]})
        for name, value in entry.set.items():
            item[name] = copy.deepcopy(value)
        for name, delta in entry.add.items():
            item[name] = int(item.get(name, 0)) + delta

    def update(self, entry: Update) -> None:
        self._guard_write()
        key = (entry.key["PK"], entry.key["SK"])
        if not _evaluate(entry.condition, self._live(key)):
            raise ConditionFailed
        self._apply_update(entry)
        self.write_log.append(f"update {key[0]}")

    # transactions -----------------------------------------------------------------------
    def transact(self, entries: Sequence[WriteEntry]) -> None:
        self._guard_write()
        if self.before_transact is not None:
            self.before_transact(self)
        keys = [self._entry_key(e) for e in entries]
        if len(set(keys)) != len(keys):
            raise StoreUnavailable("two entries target one item")  # DynamoDB rejects this too
        reasons: list[str | None] = []
        for entry, key in zip(entries, keys, strict=True):
            condition = entry.condition
            ok = _evaluate(condition, self._live(key))
            reasons.append(None if ok else CHECKED_FAILED)
        if any(reason is not None for reason in reasons):
            raise TransactionCancelled(reasons)
        for entry in entries:
            if isinstance(entry, Put):
                self._items[(entry.item["PK"], entry.item["SK"])] = copy.deepcopy(dict(entry.item))
            elif isinstance(entry, Update):
                self._apply_update(entry)
        self.write_log.append("transact " + ",".join(k[0] for k in keys))

    @staticmethod
    def _entry_key(entry: WriteEntry) -> tuple[str, str]:
        if isinstance(entry, Put):
            return (entry.item["PK"], entry.item["SK"])
        return (entry.key["PK"], entry.key["SK"])

    # test helpers -----------------------------------------------------------------------
    def snapshot(self) -> dict[tuple[str, str], dict[str, Any]]:
        return copy.deepcopy(self._items)

    def raw_put(self, item: Mapping[str, Any]) -> None:
        """Seed or mutate an item without any condition (test setup only)."""
        self._items[(item["PK"], item["SK"])] = copy.deepcopy(dict(item))

    def items_with_prefix(self, prefix: str) -> list[dict[str, Any]]:
        return [copy.deepcopy(v) for (pk, _), v in self._items.items() if pk.startswith(prefix)]


# --------------------------------------------------------------------------- S3 fake


@dataclass
class InMemoryArtifactStore:
    """FAKE ``ArtifactStore``: ``If-None-Match: *``, deletes, tampering and failure injection."""

    objects: dict[str, bytes] = field(default_factory=dict)
    write_log: list[str] = field(default_factory=list)
    delete_log: list[str] = field(default_factory=list)
    fail_get: set[str] = field(default_factory=set)
    fail_put: set[str] = field(default_factory=set)
    fail_delete: set[str] = field(default_factory=set)

    def get(self, key: str) -> bytes:
        if key in self.fail_get:
            raise ArtifactWriteFailed("injected read failure")
        try:
            return self.objects[key]
        except KeyError as error:
            raise ArtifactMissing from error

    def put_if_absent(self, key: str, body: bytes) -> None:
        if key in self.fail_put:
            raise ArtifactWriteFailed("injected write failure")
        if key in self.objects:
            raise ArtifactExists
        self.objects[key] = bytes(body)
        self.write_log.append(key)

    def delete(self, key: str) -> None:
        if key in self.fail_delete:
            raise ArtifactWriteFailed("injected delete failure")
        self.objects.pop(key, None)
        self.delete_log.append(key)

    def tamper(self, key: str, change: Callable[[bytes], bytes]) -> None:
        """Replace the stored bytes (checksum tests)."""
        self.objects[key] = change(self.objects[key])


InMemoryArtifacts = InMemoryArtifactStore


class FakeLimits:
    """FAKE ``LimitsReader``: a fixed value, or ``LimitsUnavailable`` when ``value`` is None."""

    def __init__(self, value: int | None = 20) -> None:
        self.value = value

    def max_ai_requests_per_user_per_day(self) -> int:
        if self.value is None:
            raise LimitsUnavailable("injected")
        return self.value


class RecordingWorkerInvoker:
    """FAKE ``WorkerInvoker``: records events; ``fail`` makes every invoke raise."""

    def __init__(self) -> None:
        self.events: list[dict[str, Any]] = []
        self.fail = False

    def invoke_async(self, event: Mapping[str, Any]) -> None:
        if self.fail:
            raise WorkerInvokeFailed("injected")
        self.events.append(dict(event))


# --------------------------------------------------------------------------- seed helpers


def seed_project(
    store: InMemoryPlanningStore, project_id: str = PROJECT_ID, *, deleting: bool = False
) -> None:
    item: dict[str, Any] = {"PK": f"PROJECT#{project_id}", "SK": "META", "projectId": project_id}
    if deleting:
        item["deleting"] = True
    store.raw_put(item)


def set_project_deleting(
    store: InMemoryPlanningStore, project_id: str = PROJECT_ID, *, deleting: bool = True
) -> None:
    seed_project(store, project_id, deleting=deleting)


def seed_member(store: InMemoryPlanningStore, sub: str, project_id: str = PROJECT_ID) -> None:
    store.raw_put({"PK": f"PROJECT#{project_id}", "SK": f"MEMBER#{sub}", "userSub": sub})


def seed_area(
    store: InMemoryPlanningStore, project_id: str = PROJECT_ID, area_id: str = AREA_ID
) -> None:
    store.raw_put(
        {
            "PK": f"PROJECT#{project_id}",
            "SK": f"AREA#{area_id}",
            "areaId": area_id,
            "status": "READY",
            "networkRevisionId": NETWORK_REVISION_ID,
        }
    )


def seed_scenario(
    store: InMemoryPlanningStore,
    project_id: str = PROJECT_ID,
    scenario_id: str = SCENARIO_ID,
    area_id: str = AREA_ID,
) -> None:
    store.raw_put(
        {
            "PK": f"PROJECT#{project_id}",
            "SK": f"SCENARIO#{scenario_id}",
            "scenarioId": scenario_id,
            "areaId": area_id,
        }
    )


def seed_version(
    store: InMemoryPlanningStore,
    scenario_id: str = SCENARIO_ID,
    version_id: str = VERSION_ID,
    *,
    network_revision_id: str = NETWORK_REVISION_ID,
    demand_revision_id: str = DEMAND_REVISION_ID,
) -> None:
    store.raw_put(
        {
            "PK": f"SCENARIO#{scenario_id}",
            "SK": f"VERSION#{version_id}",
            "versionId": version_id,
            "scenarioId": scenario_id,
            "networkRevisionId": network_revision_id,
            "demandRevisionId": demand_revision_id,
        }
    )


def seed_world(
    store: InMemoryPlanningStore, *, member_sub: str | None = None, deleting: bool = False
) -> None:
    """Project, area, one scenario with one version, and optionally one member."""
    seed_project(store, deleting=deleting)
    seed_area(store)
    seed_scenario(store)
    seed_version(store)
    if member_sub is not None:
        seed_member(store, member_sub)


__all__ = [
    "AREA_ID",
    "DEMAND_REVISION_ID",
    "NETWORK_REVISION_ID",
    "PROJECT_ID",
    "SCENARIO_ID",
    "VERSION_ID",
    "FakeClock",
    "FakeLimits",
    "InMemoryArtifactStore",
    "InMemoryArtifacts",
    "InMemoryPlanningStore",
    "RecordingWorkerInvoker",
    "SeqIdSource",
    "Check",
    "seed_area",
    "seed_member",
    "seed_project",
    "seed_scenario",
    "seed_version",
    "seed_world",
    "set_project_deleting",
]


# --------------------------------------------------------------------------- worker FAKES (9.1)

ZONA_RIO_INDEX_PATH = (
    Path(__file__).resolve().parents[6] / "fixtures/zona-rio/reference/network-id-index.json"
)


class ScriptedRuntimeInvoker:
    """FAKE ``RuntimeInvoker``: returns scripted responses or raises scripted failures in order.

    The responses are RECORDED or SYNTHETIC model outputs, never a live model. Every call's
    payload, token and session ID are recorded so tests can assert what crossed the boundary.
    """

    def __init__(self, script: Sequence[Any]) -> None:
        self._script = list(script)
        self.payloads: list[dict[str, Any]] = []
        self.tokens: list[str] = []
        self.sessions: list[str] = []
        self.timeouts: list[float] = []
        self.on_call: Callable[[int], None] | None = None

    def invoke(self, payload: Any, access_token: str, session: str, timeout_seconds: float) -> Any:
        self.payloads.append(payload.wire())
        self.tokens.append(access_token)
        self.sessions.append(session)
        self.timeouts.append(timeout_seconds)
        if self.on_call is not None:
            self.on_call(len(self.payloads))
        if not self._script:
            raise AssertionError("scripted runtime called more times than scripted")
        step = self._script.pop(0)
        if isinstance(step, BaseException):
            raise step
        return step


class FakeIndexLoader:
    """FAKE ``NetworkIdIndexLoader``: serves one index read-only, or fails."""

    def __init__(self, index: Any | None = None, *, fail: bool = False) -> None:
        self._index = index
        self.fail = fail
        self.calls: list[tuple[str, str, str]] = []

    @classmethod
    def zona_rio(cls) -> "FakeIndexLoader":
        from simtj_contracts import load_json, parse_contract

        parsed = parse_contract("NetworkIdIndex", load_json(ZONA_RIO_INDEX_PATH.read_bytes()))
        assert parsed.ok
        return cls(parsed.value)

    def load(self, project_id: str, area_id: str, network_revision_id: str) -> Any:
        from simtj_planning_agent.worker.handler import IndexUnavailable

        self.calls.append((project_id, area_id, network_revision_id))
        if self.fail or self._index is None:
            raise IndexUnavailable("injected")
        return self._index


class CapturingLogger:
    """Collects every line the ``simtj.planning`` logger writes (strict field checks on)."""

    def __init__(self) -> None:
        import logging as std_logging

        self.lines: list[str] = []
        self._std = std_logging
        self._handler = _ListHandler(self.lines)

    def __enter__(self) -> "CapturingLogger":
        from simtj_planning_agent import logging as plog

        logger = self._std.getLogger("simtj.planning")
        logger.addHandler(self._handler)
        self._level = logger.level
        logger.setLevel(self._std.INFO)
        plog.set_strict(True)
        return self

    def __exit__(self, *_: object) -> None:
        from simtj_planning_agent import logging as plog

        logger = self._std.getLogger("simtj.planning")
        logger.removeHandler(self._handler)
        logger.setLevel(self._level)
        plog.set_strict(False)

    def records(self) -> list[dict[str, Any]]:
        from simtj_contracts import load_json

        return [load_json(line) for line in self.lines]

    def events(self, name: str) -> list[dict[str, Any]]:
        return [r for r in self.records() if r.get("event") == name]


class _ListHandler(logging.Handler):
    def __init__(self, sink: list[str]) -> None:
        super().__init__()
        self._sink = sink

    def emit(self, record: logging.LogRecord) -> None:
        self._sink.append(record.getMessage())
