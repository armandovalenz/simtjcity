"""Py_Run_Event_Publisher (Requirement 8): validate, stale-guard, bounded retry, never raise.

Twin of ``services/realtime/src/publisher``. ``simulation-lifecycle`` imports
``RunEventPublisher`` and ``PublishTarget`` from the package root (X-09).
"""

import re
import sys
import time
import uuid
from collections import OrderedDict
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from random import random as _random
from typing import Any

from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import MAX_MQTT_PAYLOAD_BYTES  # gap X-17: not on the root
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import ContractIssues, to_error_envelope, to_wire

from simtj_realtime.log import build_publish_failure_log_line
from simtj_realtime.retry import (
    MAX_PUBLISH_RETRIES,
    classify_transport_error,
    publish_retry_delay_seconds,
)
from simtj_realtime.topics import TopicIdError, build_run_topics, topic_kind_for
from simtj_realtime.transport import IotDataPortProtocol

_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE)
_SAFE_ID = re.compile(r"[A-Za-z0-9._-]{1,128}")
DEFAULT_MAX_TRACKED_RUNS = 1000

_MESSAGES = {
    "EVENT_INVALID": "The run event failed validation.",
    "TOPIC_ID_INVALID": "The project or environment cannot form a topic.",
    "PAYLOAD_TOO_LARGE": "The run event is larger than the MQTT payload limit.",
    "EVENT_SEQUENCE_STALE": "The event sequence is not newer than the last one sent.",
    "PUBLISH_FAILED": "The run event could not be delivered.",
    "INTERNAL_ERROR": "The run event could not be published.",
}


@dataclass(frozen=True)
class PublishTarget:
    env: str
    project_id: str


@dataclass(frozen=True)
class PublishResult:
    ok: bool
    topic: str | None = None
    event_id: str | None = None
    error: dict[str, Any] | None = None  # ErrorEnvelope wire dict


@dataclass(frozen=True)
class Prepared:
    ok: bool
    topic: str | None = None
    kind: str | None = None
    run_id: str | None = None
    event_id: str | None = None
    sequence: int | None = None
    correlation_id: str | None = None
    type: str | None = None
    payload: bytes | None = None
    error: dict[str, Any] | None = None
    partial: dict[str, Any] = field(default_factory=dict)


def _envelope(code: str, correlation_id: str, field_errors: tuple[Any, ...] = ()) -> dict[str, Any]:
    issues = ContractIssues(code=code, field_errors=field_errors)
    return to_wire(to_error_envelope(issues, correlation_id, _MESSAGES[code]))


def partial_fields(event: Any) -> dict[str, Any]:
    """Loggable fields of an arbitrary input; never the body."""
    if not isinstance(event, Mapping):
        return {}
    out: dict[str, Any] = {}
    run_id, event_id, kind = event.get("runId"), event.get("eventId"), event.get("type")
    seq, corr = event.get("sequence"), event.get("correlationId")
    if isinstance(run_id, str) and _SAFE_ID.fullmatch(run_id):
        out["runId"] = run_id
    if isinstance(event_id, str) and _SAFE_ID.fullmatch(event_id):
        out["eventId"] = event_id
    if isinstance(kind, str) and _SAFE_ID.fullmatch(kind):
        out["type"] = kind
    if isinstance(seq, int) and not isinstance(seq, bool) and abs(seq) <= 2**53 - 1:
        out["sequence"] = seq
    if isinstance(corr, str) and _UUID.fullmatch(corr):
        out["correlationId"] = corr
    return out


def prepare_publish(
    event: Mapping[str, Any],
    target: PublishTarget,
    new_correlation_id: Callable[[], str],
    max_payload_bytes: int = MAX_MQTT_PAYLOAD_BYTES,
) -> Prepared:
    """Same steps and order as TypeScript ``preparePublish``."""
    partial = partial_fields(event)
    correlation_id = partial.get("correlationId") or new_correlation_id()
    parsed = parse_contract("RunEvent", event)
    if not parsed.ok:
        assert parsed.issues is not None
        error = _envelope("EVENT_INVALID", correlation_id, parsed.issues.field_errors)
        return Prepared(ok=False, error=error, partial=partial)
    wire = to_wire(parsed.value)  # type: ignore[arg-type]
    try:
        topics = build_run_topics(target.env, target.project_id, wire["runId"])
    except TopicIdError:
        return Prepared(
            ok=False, error=_envelope("TOPIC_ID_INVALID", correlation_id), partial=partial
        )
    kind = topic_kind_for(wire["type"])
    payload = canonical_json(wire).encode("utf-8")
    if len(payload) > max_payload_bytes:
        return Prepared(
            ok=False, error=_envelope("PAYLOAD_TOO_LARGE", correlation_id), partial=partial
        )
    return Prepared(
        ok=True,
        topic=topics.telemetry if kind == "telemetry" else topics.events,
        kind=kind,
        run_id=wire["runId"],
        event_id=wire["eventId"],
        sequence=wire["sequence"],
        correlation_id=wire["correlationId"],
        type=wire["type"],
        payload=payload,
        partial=partial,
    )


def _stderr_log(line: str) -> None:
    print(line, file=sys.stderr, flush=True)


class RunEventPublisher:
    """Publishes validated ``RunEvent`` wire dicts. ``publish`` never raises."""

    def __init__(
        self,
        transport: IotDataPortProtocol,
        *,
        sleep: Callable[[float], None] = time.sleep,
        random: Callable[[], float] = _random,
        clock: Callable[[], float] = time.monotonic,
        log: Callable[[str], None] = _stderr_log,
        new_correlation_id: Callable[[], str] = lambda: str(uuid.uuid4()),
        max_tracked_runs: int = DEFAULT_MAX_TRACKED_RUNS,
        max_payload_bytes: int = MAX_MQTT_PAYLOAD_BYTES,
    ) -> None:
        self._transport = transport
        self._sleep = sleep
        self._random = random
        self._clock = clock
        self._log = log
        self._new_id = new_correlation_id
        self._max_tracked = max_tracked_runs
        self._max_payload = max_payload_bytes
        self._last_sent: OrderedDict[str, int] = OrderedDict()

    def _touch(self, key: str, sequence: int) -> None:
        self._last_sent.pop(key, None)
        self._last_sent[key] = sequence
        while len(self._last_sent) > self._max_tracked:
            self._last_sent.popitem(last=False)

    def _fail(
        self,
        started: float,
        partial: dict[str, Any],
        error: dict[str, Any],
        attempts: int,
    ) -> PublishResult:
        try:
            fields = {
                "event": "publish.failed",
                **partial,
                "correlationId": error["correlationId"],
                "code": error["code"],
                "durationMs": max(0, int((self._clock() - started) * 1000)),
                "attempts": attempts,
            }
            self._log(build_publish_failure_log_line(fields))
        except Exception:  # noqa: BLE001 - a failing logger must not turn a result into a raise
            pass
        return PublishResult(ok=False, error=error)

    def publish(self, event: Mapping[str, Any], target: PublishTarget) -> PublishResult:
        started = self._clock()
        partial: dict[str, Any] = {}
        correlation_id = ""
        try:
            partial = partial_fields(event)
            prepared = prepare_publish(event, target, self._new_id, self._max_payload)
            if not prepared.ok:
                assert prepared.error is not None
                return self._fail(started, partial, prepared.error, 0)
            assert prepared.correlation_id is not None
            assert prepared.sequence is not None
            assert prepared.payload is not None and prepared.topic is not None
            correlation_id = prepared.correlation_id
            key = f"{prepared.run_id}:{prepared.kind}"
            last = self._last_sent.get(key)
            if last is not None and prepared.sequence <= last:
                error = _envelope("EVENT_SEQUENCE_STALE", correlation_id)
                return self._fail(started, partial, error, 0)
            attempts = 0
            while True:
                attempts += 1
                try:
                    self._transport.publish(
                        topic=prepared.topic, payload=prepared.payload, qos=1, retain=False
                    )
                    self._touch(key, prepared.sequence)
                    return PublishResult(ok=True, topic=prepared.topic, event_id=prepared.event_id)
                except Exception as e:  # noqa: BLE001 - classified below
                    if classify_transport_error(e) == "NON_RETRYABLE":
                        error = _envelope("INTERNAL_ERROR", correlation_id)
                        return self._fail(started, partial, error, attempts)
                    if attempts > MAX_PUBLISH_RETRIES:
                        error = _envelope("PUBLISH_FAILED", correlation_id)
                        return self._fail(started, partial, error, attempts)
                    index: Any = attempts - 1
                    self._sleep(publish_retry_delay_seconds(index, self._random))
        except Exception:  # noqa: BLE001 - 8.7: never raise
            ident = correlation_id or partial.get("correlationId") or self._safe_id()
            return self._fail(started, partial, _envelope("INTERNAL_ERROR", ident), 0)

    def _safe_id(self) -> str:
        try:
            return self._new_id()
        except Exception:  # noqa: BLE001
            return str(uuid.uuid4())
