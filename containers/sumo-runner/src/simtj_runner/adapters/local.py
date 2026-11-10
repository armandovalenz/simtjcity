"""Local_Runner_Mode adapters (design "Local_Runner_Mode", requirement 16).

``FsBlobStore`` maps keys to paths under a root (``put_new`` fails if the file exists),
``FileRunStatusStore`` keeps the run item in a JSON file with the same conditional semantics as
DynamoDB, and ``JsonlEventSink`` validates events and appends them to ``events.jsonl``. They
implement the same ports as the AWS adapters, so ``execute_run`` is the same code in both modes.
"""

from __future__ import annotations

import json
import os
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

from simtj_contracts import parse_contract

from simtj_runner.events import publish_safely, stage_event
from simtj_runner.logging import JsonLogger
from simtj_runner.ports import EventSink, ObjectExists, ObjectMissing
from simtj_runner.transition import (
    TERMINAL_STATUSES,
    Planned,
    TransitionRequest,
    classify_condition_failure,
    plan_transition,
)


class FsBlobStore:
    """Keys are relative POSIX paths under ``root``. Reads fall back to ``read_roots`` in order,
    so a run can read the inputs directory and write the outputs directory."""

    def __init__(self, root: Path, read_roots: Sequence[Path] = ()) -> None:
        self._root = root
        self._read_roots = tuple(read_roots)

    def _path(self, root: Path, key: str) -> Path:
        parts = key.split("/")
        if not key or key.startswith("/") or any(p in {"", ".", ".."} for p in parts):
            raise ValueError("key is not a safe relative path")
        return root.joinpath(*parts)

    def get(self, key: str) -> bytes:
        for root in (self._root, *self._read_roots):
            path = self._path(root, key)
            if path.is_file():
                return path.read_bytes()
        raise ObjectMissing

    def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
        del content_type, correlation_id  # carried by S3 metadata only
        path = self._path(self._root, key)
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            with path.open("xb") as handle:
                handle.write(body)
        except FileExistsError:
            raise ObjectExists from None

    def exists(self, key: str) -> bool:
        return any(self._path(r, key).is_file() for r in (self._root, *self._read_roots))


class JsonlEventSink:
    """Validate each event against ``RunEvent`` and append it to ``events.jsonl``."""

    def __init__(self, path: Path) -> None:
        self._path = path
        path.parent.mkdir(parents=True, exist_ok=True)

    def publish(self, event: Mapping[str, Any], *, project_id: str) -> None:
        del project_id
        if not parse_contract("RunEvent", dict(event)).ok:
            raise ValueError("event does not satisfy the RunEvent contract")
        with self._path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(event, sort_keys=True, separators=(",", ":")) + "\n")


class UnavailableEventSink:
    """The task's publisher before the realtime Python publisher exists (X-09): every publish
    fails, ``publish_safely`` logs it and the run state is unaffected (4.7). Nothing is
    pretended to be published."""

    def publish(self, event: Mapping[str, Any], *, project_id: str) -> None:
        raise RuntimeError("realtime publisher is not available")


class FileRunStatusStore:
    """The run item in a JSON file, written atomically; transitions are conditional and
    monotonic exactly like ``DynamoRunStatusStore`` (it reuses ``plan_transition``)."""

    def __init__(
        self,
        path: Path,
        *,
        events: EventSink,
        log: JsonLogger,
        now_iso: Callable[[], str],
    ) -> None:
        self._path = path
        self._events = events
        self._log = log
        self._now_iso = now_iso

    def create(self, item: Mapping[str, Any]) -> None:
        if self._path.exists():
            raise FileExistsError
        self._write(dict(item))

    def read(self) -> dict[str, Any]:
        loaded: dict[str, Any] = json.loads(self._path.read_text(encoding="utf-8"))
        return loaded

    def _write(self, item: dict[str, Any]) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self._path.with_suffix(".tmp")
        temporary.write_text(json.dumps(item, sort_keys=True, indent=2) + "\n", encoding="utf-8")
        os.replace(temporary, self._path)

    def transition(
        self,
        run_id: str,
        from_status: str,
        to_status: str,
        correlation_id: str,
        fields: Mapping[str, Any] | None = None,
    ) -> str:
        item = self.read()
        request = TransitionRequest(run_id, from_status, to_status, correlation_id, fields or {})
        now = self._now_iso()
        planned = plan_transition(request, now)
        if not isinstance(planned, Planned):
            return "REJECTED"
        if item.get("status") != from_status:
            return classify_condition_failure(item.get("status"), request)
        item.update(planned.plan.update.set)
        self._write(item)
        events: list[dict[str, Any]] = [
            stage_event(
                run_id=run_id,
                correlation_id=correlation_id,
                from_status=from_status,
                to_status=to_status,
                occurred_at=now,
            )
        ]
        assert to_status not in TERMINAL_STATUSES  # the runner never writes a terminal status
        for event in events:
            publish_safely(
                self._events,
                event,
                project_id=str(item.get("projectId", "")),
                log=self._log,
                run_id=run_id,
                correlation_id=correlation_id,
            )
        return "APPLIED"

    def record_result_manifest_checksum(self, run_id: str, checksum: str) -> bool:
        del run_id
        item = self.read()
        if item.get("status") != "RUNNING":
            return False
        item["resultManifestChecksum"] = checksum
        self._write(item)
        return True

    def is_cancel_requested(self, run_id: str) -> bool:
        del run_id
        item = self.read()
        return "cancelRequestedAt" in item or item.get("status") == "CANCELLED"
