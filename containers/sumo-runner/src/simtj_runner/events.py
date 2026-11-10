"""Run event builders and throttles (design "Event sequence", requirements 4.2 to 4.8).

Builders take typed values only. No free text from a request, a tool or an exception reaches an
event (4.5, 4.6): warning messages come from a fixed table. Every event is validated with
``parse_contract("RunEvent")`` and measured against ``MAX_MQTT_PAYLOAD_BYTES``. Publishing never
decides run state (4.7).
"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping, Sequence
from fractions import Fraction
from typing import Any, Final

from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import MAX_MQTT_PAYLOAD_BYTES, MAX_TELEMETRY_VEHICLES

from simtj_runner.logging import JsonLogger
from simtj_runner.ports import EventSink
from simtj_runner.sequence import event_id, event_sequence

SCHEMA_VERSION: Final[str] = "1.0.0"
PROGRESS_MIN_WALL_SECONDS: Final[float] = 5.0
TELEMETRY_MIN_WALL_SECONDS: Final[float] = 2.0

# Fixed warning codes and message templates; the only variable part is an integer count.
WARNING_MESSAGES: Final[dict[str, str]] = {
    "UNROUTABLE_TRIPS": "{count} demand trips could not be routed and were left out of the run.",
}


class EventError(ValueError):
    """An event failed its contract or its size bound. The offending value is never echoed."""


def _finish(event: dict[str, Any]) -> dict[str, Any]:
    result = parse_contract("RunEvent", event)
    if not result.ok:
        raise EventError("event does not satisfy the RunEvent contract")
    size = len(json.dumps(event, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    if size > MAX_MQTT_PAYLOAD_BYTES:
        raise EventError("event exceeds the MQTT payload bound")
    return event


def _base(
    event_type: str, run_id: str, correlation_id: str, occurred_at: str, sequence: int
) -> dict[str, Any]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "type": event_type,
        "eventId": event_id(run_id, sequence),
        "runId": run_id,
        "correlationId": correlation_id,
        "occurredAt": occurred_at,
        "sequence": sequence,
    }


def stage_event(
    *, run_id: str, correlation_id: str, from_status: str, to_status: str, occurred_at: str
) -> dict[str, Any]:
    """``run.stage`` into ``to_status``: counter 0 of that stage (SL-2)."""
    event = _base("run.stage", run_id, correlation_id, occurred_at, event_sequence(to_status, 0))
    event["fromStatus"] = from_status
    event["toStatus"] = to_status
    return _finish(event)


def completed_event(
    *,
    run_id: str,
    correlation_id: str,
    status: str,
    occurred_at: str,
    result_manifest_s3_key: str | None = None,
    failure_category: str | None = None,
) -> dict[str, Any]:
    """``run.completed``: counter 1 of the terminal rank (the two highest sequence values)."""
    event = _base("run.completed", run_id, correlation_id, occurred_at, event_sequence(status, 1))
    event["status"] = status
    if result_manifest_s3_key is not None and status == "SUCCEEDED":
        event["resultManifestS3Key"] = result_manifest_s3_key
    if failure_category is not None and status == "FAILED":
        event["failureCategory"] = failure_category
    return _finish(event)


def progress_event(
    *,
    run_id: str,
    correlation_id: str,
    occurred_at: str,
    sequence: int,
    progress_percent: int,
    sim_time_seconds: float | None = None,
    status: str = "RUNNING",
) -> dict[str, Any]:
    event = _base("run.progress", run_id, correlation_id, occurred_at, sequence)
    event["status"] = status
    event["progressPercent"] = progress_percent
    if sim_time_seconds is not None:
        event["simTimeSeconds"] = sim_time_seconds
    return _finish(event)


def warning_event(
    *,
    run_id: str,
    correlation_id: str,
    occurred_at: str,
    sequence: int,
    code: str,
    count: int,
) -> dict[str, Any]:
    template = WARNING_MESSAGES.get(code)
    if template is None:
        raise EventError("unknown warning code")
    if isinstance(count, bool) or not isinstance(count, int) or count < 0:
        raise EventError("count must be a non-negative integer")
    event = _base("run.warning", run_id, correlation_id, occurred_at, sequence)
    event["code"] = code
    event["message"] = template.format(count=count)
    return _finish(event)


def telemetry_event(
    *,
    run_id: str,
    correlation_id: str,
    occurred_at: str,
    sequence: int,
    sim_time_seconds: float,
    vehicles: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """``vehicles``: ``{vehicleId, position: (lon, lat), speedMps, headingDeg}`` dictionaries."""
    if len(vehicles) > MAX_TELEMETRY_VEHICLES:
        raise EventError("too many telemetry vehicles")
    event = _base("run.telemetry", run_id, correlation_id, occurred_at, sequence)
    event["sample"] = {"simTimeSeconds": sim_time_seconds, "vehicles": [dict(v) for v in vehicles]}
    return _finish(event)


def publish_safely(
    sink: EventSink,
    event: Mapping[str, Any],
    *,
    project_id: str,
    log: JsonLogger,
    run_id: str,
    correlation_id: str,
) -> bool:
    """Publish ``event``; log and swallow a failure. Never changes run status (4.7)."""
    try:
        result = sink.publish(event, project_id=project_id)  # type: ignore[func-returns-value]
    except Exception:  # noqa: BLE001 - a publish failure must never fail the run
        log.log(
            "WARNING",
            "runner.publish.failed",
            runId=run_id,
            correlationId=correlation_id,
            outcome="PUBLISH_FAILED",
        )
        return False
    ok = getattr(result, "ok", None)
    if isinstance(result, Mapping):
        ok = result.get("ok")
    if ok is False:
        log.log(
            "WARNING",
            "runner.publish.failed",
            runId=run_id,
            correlationId=correlation_id,
            outcome="PUBLISH_FAILED",
        )
        return False
    return True


class ProgressThrottle:
    """Wall-clock throttle for ``run.progress`` (requirement 4.2).

    ``maybe_emit`` returns ``floor(simTime / duration x 100)`` at most once per 5 wall seconds
    and never returns 100: the single event at 100 comes from ``finish`` after the last batch.
    """

    def __init__(self, duration_seconds: int) -> None:
        if duration_seconds <= 0:
            raise ValueError("duration must be positive")
        self._duration = duration_seconds
        self._last_emit: float | None = None
        self._finished = False

    def percent(self, sim_time: float) -> int:
        if not math.isfinite(sim_time) or sim_time < 0:
            return 0
        # Exact: Fraction(float) is the float's exact value, so 29.0 / 100 x 100 is 29, not 28.
        return min(100, math.floor(Fraction(sim_time) * 100 / self._duration))

    def maybe_emit(self, sim_time: float, now: float) -> int | None:
        percent = self.percent(sim_time)
        if percent >= 100 or self._finished:
            return None
        if self._last_emit is not None and now - self._last_emit < PROGRESS_MIN_WALL_SECONDS:
            return None
        self._last_emit = now
        return percent

    def finish(self) -> int | None:
        """The one event at 100, exactly once."""
        if self._finished:
            return None
        self._finished = True
        return 100


class TelemetryThrottle:
    """At most one sample per 2 wall seconds, at most ``MAX_TELEMETRY_VEHICLES`` vehicles."""

    def __init__(self) -> None:
        self._last_emit: float | None = None

    def due(self, now: float) -> bool:
        """Whether ``maybe_sample`` would emit at ``now`` (lets the caller skip a costly read)."""
        return self._last_emit is None or now - self._last_emit >= TELEMETRY_MIN_WALL_SECONDS

    def maybe_sample(
        self, now: float, vehicles: Sequence[Mapping[str, Any]]
    ) -> list[Mapping[str, Any]] | None:
        if self._last_emit is not None and now - self._last_emit < TELEMETRY_MIN_WALL_SECONDS:
            return None
        self._last_emit = now
        return list(vehicles[:MAX_TELEMETRY_VEHICLES])
