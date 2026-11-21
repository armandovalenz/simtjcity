"""In-memory FAKES for the Evaluation_API and Evaluation_Worker (tasks 9.1 and 11.1).

Everything here is a labelled FAKE: no DynamoDB, S3, Lambda, Bedrock or network call is made, and
nothing in this module is evidence of an AWS execution. The fakes implement the ports in
``simtj_evaluation_agent.ports`` so the REAL handlers run against them.
"""

import copy
import uuid
from collections.abc import Callable, Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, Final

from simtj_evaluation_agent.api.comparison_client import ComparisonOutcome, Unavailable
from simtj_evaluation_agent.items import project_pk
from simtj_evaluation_agent.ports import (
    ConditionFailed,
    Item,
    ObjectExists,
    Put,
    StoreUnavailable,
    TransactEntry,
    TransactionCancelled,
    Update,
)

FAKE_LABEL: Final = "FAKE: in-memory test double, not an AWS execution"
_CONDITION_FAILED: Final = "ConditionalCheckFailed"


class FakeClock:
    """A settable clock with millisecond ISO timestamps."""

    def __init__(self, start: datetime | None = None) -> None:
        self._now = start or datetime(2026, 10, 30, 20, 0, 0, tzinfo=UTC)

    def now(self) -> datetime:
        return self._now

    def now_iso(self) -> str:
        return self._now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{self._now.microsecond // 1000:03d}Z"

    def advance(self, seconds: float = 0, milliseconds: int = 0) -> None:
        self._now += timedelta(seconds=seconds, milliseconds=milliseconds)


class SeqIdSource:
    """Sequential IDs that match the contract patterns (``req-``, ``rep-``, UUID)."""

    def __init__(self) -> None:
        self._n = {"req": 0, "rep": 0, "cor": 0}

    def _next(self, kind: str) -> int:
        self._n[kind] += 1
        return self._n[kind]

    def request_id(self) -> str:
        return f"req-k{self._next('req'):025x}"

    def report_id(self) -> str:
        return f"rep-k{self._next('rep'):025x}"

    def correlation_id(self) -> str:
        return str(uuid.UUID(int=self._next("cor")))


class InMemoryEvaluationStore:
    """DynamoDB semantics the handlers rely on: conditional writes, ascending ``Query`` with a
    ``begins_with`` sort-key prefix and ``Limit``, all-or-nothing ``TransactWriteItems`` with
    per-entry cancellation reasons, and TTL (an expired record counts as absent)."""

    def __init__(self, clock: FakeClock | None = None) -> None:
        self.clock = clock or FakeClock()
        self._items: dict[tuple[str, str], Item] = {}
        self.fail_next: dict[str, int] = {}
        self.before: dict[str, Callable[[], None]] = {}
        self.calls: list[str] = []

    # -- helpers --------------------------------------------------------------------------
    def _hook(self, op: str) -> None:
        self.calls.append(op)
        callback = self.before.get(op)
        if callback is not None:
            callback()
        if self.fail_next.get(op, 0) > 0:
            self.fail_next[op] -= 1
            raise StoreUnavailable(op)

    def _live(self, pk: str, sk: str) -> Item | None:
        item = self._items.get((pk, sk))
        if item is None:
            return None
        expires = item.get("expiresAt")
        if isinstance(expires, int | float) and expires <= self.clock.now().timestamp():
            return None
        return item

    def snapshot(self) -> dict[tuple[str, str], Item]:
        return copy.deepcopy(self._items)

    # -- port -----------------------------------------------------------------------------
    def get_item(self, pk: str, sk: str) -> Item | None:
        self._hook("get_item")
        item = self._live(pk, sk)
        return copy.deepcopy(item) if item is not None else None

    def put_item(self, item: Item, *, if_absent: bool = True) -> None:
        self._hook("put_item")
        key = (item["PK"], item["SK"])
        if if_absent and self._live(*key) is not None:
            raise ConditionFailed("put_item")
        self._items[key] = copy.deepcopy(item)

    def update_item(
        self,
        pk: str,
        sk: str,
        values: Mapping[str, Any],
        *,
        expect_status: tuple[str, ...] | None = None,
    ) -> None:
        self._hook("update_item")
        current = self._live(pk, sk)
        if current is None or (
            expect_status is not None and current.get("status") not in expect_status
        ):
            raise ConditionFailed("update_item")
        current.update(copy.deepcopy(dict(values)))

    def query_prefix(
        self, pk: str, sk_prefix: str, *, limit: int, ascending: bool = True
    ) -> list[Item]:
        self._hook("query_prefix")
        rows = sorted(
            (k for k in self._items if k[0] == pk and k[1].startswith(sk_prefix)),
            key=lambda k: k[1],
            reverse=not ascending,
        )
        live = [self._items[k] for k in rows if self._live(*k) is not None]
        return [copy.deepcopy(i) for i in live[:limit]]

    def transact_write(self, entries: Sequence[TransactEntry]) -> None:
        self._hook("transact_write")
        reasons: list[str | None] = []
        for entry in entries:
            ok = True
            if isinstance(entry, Put):
                ok = not entry.if_absent or self._live(entry.item["PK"], entry.item["SK"]) is None
            elif isinstance(entry, Update):
                current = self._live(entry.pk, entry.sk)
                ok = current is not None and (
                    entry.expect_status is None or current.get("status") in entry.expect_status
                )
            else:
                project = self._live(project_pk(entry.project_id), "META")
                ok = project is not None and project.get("deleting") is not True
            reasons.append(None if ok else _CONDITION_FAILED)
        if any(reasons):
            raise TransactionCancelled(reasons)
        for entry in entries:
            if isinstance(entry, Put):
                self._items[(entry.item["PK"], entry.item["SK"])] = copy.deepcopy(entry.item)
            elif isinstance(entry, Update):
                self._items[(entry.pk, entry.sk)].update(copy.deepcopy(dict(entry.values)))

    # -- seed helpers (read-only evidence, Zona Río IDs) -------------------------------------
    def seed_project(self, project_id: str, *, deleting: bool | None = None) -> None:
        item: Item = {"PK": project_pk(project_id), "SK": "META", "projectId": project_id}
        if deleting is not None:
            item["deleting"] = deleting
        self._items[(item["PK"], item["SK"])] = item

    def seed_member(self, project_id: str, sub: str, role: str = "SCENARIO_RUNNER") -> None:
        item: Item = {
            "PK": project_pk(project_id),
            "SK": f"MEMBER#{sub}",
            "projectId": project_id,
            "userSub": sub,
            "role": role,
        }
        self._items[(item["PK"], item["SK"])] = item

    def remove_member(self, project_id: str, sub: str) -> None:
        self._items.pop((project_pk(project_id), f"MEMBER#{sub}"), None)

    def set_deleting(self, project_id: str, deleting: bool = True) -> None:
        self._items[(project_pk(project_id), "META")]["deleting"] = deleting

    def seed_comparison_pointer(self, comparison_id: str, project_id: str) -> None:
        item: Item = {
            "PK": f"COMPARISON#{comparison_id}",
            "SK": "META",
            "comparisonId": comparison_id,
            "projectId": project_id,
        }
        self._items[(item["PK"], item["SK"])] = item

    def seed(self, item: Item) -> None:
        """Insert a prebuilt item (for example from an ``items.py`` builder)."""
        self._items[(item["PK"], item["SK"])] = copy.deepcopy(item)


class InMemoryArtifacts:
    """``If-None-Match: *`` puts, a write and delete log, byte tampering and per-key failures."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.writes: list[str] = []
        self.deletes: list[str] = []
        self.fail_put: dict[str, Exception] = {}
        self.fail_delete: dict[str, Exception] = {}
        self.fail_get: dict[str, Exception] = {}

    def get(self, key: str) -> bytes | None:
        if key in self.fail_get:
            raise self.fail_get[key]
        return self.objects.get(key)

    def put_if_absent(self, key: str, body: bytes) -> None:
        if key in self.fail_put:
            raise self.fail_put[key]
        if key in self.objects:
            raise ObjectExists(key)
        self.objects[key] = bytes(body)
        self.writes.append(key)

    def delete(self, key: str) -> None:
        if key in self.fail_delete:
            raise self.fail_delete[key]
        self.objects.pop(key, None)
        self.deletes.append(key)

    def tamper(self, key: str, mutate: Callable[[bytes], bytes] | None = None) -> None:
        body = self.objects[key]
        self.objects[key] = mutate(body) if mutate else body[:-1] + bytes([body[-1] ^ 1])


InMemoryArtifactStore = InMemoryArtifacts


class FakeComparisonClient:
    """Scripted Comparison_Service outcomes. Records each call, its token and correlation ID."""

    def __init__(self, *outcomes: ComparisonOutcome) -> None:
        self._outcomes = list(outcomes)
        self.calls: list[dict[str, Any]] = []

    def create(
        self,
        project_id: str,
        baseline_run_id: str,
        comparison_run_ids: Sequence[str],
        *,
        access_token: str,
        correlation_id: str,
    ) -> ComparisonOutcome:
        self.calls.append(
            {
                "projectId": project_id,
                "baselineRunId": baseline_run_id,
                "comparisonRunIds": list(comparison_run_ids),
                "accessToken": access_token,
                "correlationId": correlation_id,
            }
        )
        return self._outcomes.pop(0) if self._outcomes else Unavailable()


class RecordingWorkerInvoker:
    """Records the asynchronous worker events; ``fail`` makes the next invoke raise."""

    def __init__(self) -> None:
        self.events: list[dict[str, str]] = []
        self.fail = False

    def invoke_async(self, event: Mapping[str, str]) -> None:
        if self.fail:
            raise StoreUnavailable("worker invoke failed")
        self.events.append(dict(event))


class ScriptedRuntimeInvoker:
    """FAKE runtime: returns a scripted sequence of responses (or raises scripted exceptions).

    It records every payload, token, session ID and timeout. No Bedrock or AgentCore call is made.
    """

    def __init__(self, *script: Any) -> None:
        self._script = list(script)
        self.calls: list[dict[str, Any]] = []

    def invoke(
        self,
        payload: Any,
        access_token: str,
        *,
        session_id: str,
        timeout_seconds: float,
    ) -> Any:
        self.calls.append(
            {
                "payload": payload,
                "accessToken": access_token,
                "sessionId": session_id,
                "timeoutSeconds": timeout_seconds,
            }
        )
        if not self._script:
            raise AssertionError("ScriptedRuntimeInvoker has no scripted response left")
        step = self._script.pop(0)
        if isinstance(step, BaseException):
            raise step
        return step


class CapturingLogger:
    """Runs the real closed-field logger in strict mode and keeps every accepted record."""

    def __init__(self) -> None:
        self.records: list[dict[str, Any]] = []

    def __call__(self, event: str, **fields: Any) -> dict[str, Any] | None:
        from simtj_evaluation_agent.logging import log_event

        record = log_event(event, strict=True, **fields)
        if record is not None:
            self.records.append(record)
        return record

    def events(self, name: str) -> list[dict[str, Any]]:
        return [r for r in self.records if r["event"] == name]
