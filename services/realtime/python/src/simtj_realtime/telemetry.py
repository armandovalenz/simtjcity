"""Telemetry_Coalescer (Requirement 5; design RT-13).

Turns the runner's raw vehicle states into at most one bounded ``run.telemetry`` event per
interval. It only builds events; the runner passes them to ``RunEventPublisher.publish``. The
runner creates it on entering ``RUNNING``, calls ``poll()`` between TraCI batches and calls
``close()`` before ``FINALIZING`` (X-09).
"""

import hashlib
import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import (  # gap X-17: not on the root
    MAX_MQTT_PAYLOAD_BYTES,
    MAX_TELEMETRY_VEHICLES,
)
from simtj_contracts.canonical_json import canonical_json

SCHEMA_VERSION = "1.0.0"
_MAX_SAFE_SEQUENCE = 2**53 - 1


@dataclass(frozen=True)
class RawVehicleState:
    vehicle_id: str
    lon: float
    lat: float
    speed_mps: float
    heading_deg: float


@dataclass(frozen=True)
class TelemetryBuild:
    """Result of ``build_telemetry_event``: an event, or ``None`` with ``invalid`` set."""

    event: dict[str, Any] | None
    trimmed: int = 0
    invalid: bool = False


def vehicle_rank_key(vehicle_id: str) -> bytes:
    """SHA-256 digest of the UTF-8 vehicle ID: the stable ranking key."""
    return hashlib.sha256(vehicle_id.encode("utf-8")).digest()


def select_vehicles(
    states: Sequence[RawVehicleState], limit: int = MAX_TELEMETRY_VEHICLES
) -> list[RawVehicleState]:
    """Last duplicate wins, ascending SHA-256, ties by ``vehicle_id``, first ``limit``."""
    unique: dict[str, RawVehicleState] = {}
    for state in states:
        unique[state.vehicle_id] = state
    ranked = sorted(unique.values(), key=lambda s: (vehicle_rank_key(s.vehicle_id), s.vehicle_id))
    return ranked[:limit]


def _heading(value: float) -> float:
    rounded = round(value, 1)
    return 0.0 if rounded == 360.0 else rounded


def _vehicle_wire(v: RawVehicleState) -> dict[str, Any]:
    return {
        "vehicleId": v.vehicle_id,
        "position": [round(v.lon, 6), round(v.lat, 6)],
        "speedMps": round(v.speed_mps, 2),
        "headingDeg": _heading(v.heading_deg),
    }


def _document(
    *,
    run_id: str,
    correlation_id: str,
    sequence: int,
    event_id: str,
    occurred_at: str,
    sim_time_seconds: float,
    vehicles: Sequence[RawVehicleState],
) -> dict[str, Any]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "eventId": event_id,
        "runId": run_id,
        "sequence": sequence,
        "type": "run.telemetry",
        "occurredAt": occurred_at,
        "correlationId": correlation_id,
        "sample": {
            "simTimeSeconds": sim_time_seconds,
            "vehicles": [_vehicle_wire(v) for v in vehicles],
        },
    }


def _valid(doc: dict[str, Any]) -> bool:
    return parse_contract("RunEvent", doc).ok


def _size(doc: dict[str, Any]) -> int:
    return len(canonical_json(doc).encode("utf-8"))


def build_telemetry_event(
    *,
    run_id: str,
    correlation_id: str,
    sequence: int,
    event_id: str,
    occurred_at: str,
    sim_time_seconds: float,
    vehicles: Sequence[RawVehicleState],
) -> TelemetryBuild:
    """Rounds and normalizes (RT-13), validates against ``RunEvent`` and measures the bytes.

    A sample that fails validation gives ``event=None, invalid=True`` (``TELEMETRY_INVALID``).
    A valid sample over ``MAX_MQTT_PAYLOAD_BYTES`` loses vehicles from the end until it fits and
    reports the count in ``trimmed`` (``TELEMETRY_TRIMMED``).
    """
    if not math.isfinite(sim_time_seconds):
        return TelemetryBuild(event=None, invalid=True)
    kept = list(vehicles)
    common: dict[str, Any] = {
        "run_id": run_id,
        "correlation_id": correlation_id,
        "sequence": sequence,
        "event_id": event_id,
        "occurred_at": occurred_at,
        "sim_time_seconds": sim_time_seconds,
    }
    doc = _document(**common, vehicles=kept)
    if not _valid(doc):
        return TelemetryBuild(event=None, invalid=True)
    if _size(doc) <= MAX_MQTT_PAYLOAD_BYTES:
        return TelemetryBuild(event=doc)
    lo, hi = 0, len(kept) - 1  # largest prefix that fits
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if _size(_document(**common, vehicles=kept[:mid])) <= MAX_MQTT_PAYLOAD_BYTES:
            lo = mid
        else:
            hi = mid - 1
    fitted = _document(**common, vehicles=kept[:lo])
    if _size(fitted) > MAX_MQTT_PAYLOAD_BYTES:
        return TelemetryBuild(event=None, invalid=True)
    return TelemetryBuild(event=fitted, trimmed=len(kept) - lo)


class TelemetryCoalescer:
    """At most one event per ``interval_seconds``, from the latest offered snapshot as a whole."""

    def __init__(
        self,
        *,
        run_id: str,
        correlation_id: str,
        next_sequence: Callable[[], int],
        event_id_for: Callable[[int], str],
        monotonic: Callable[[], float],
        utc_now_iso: Callable[[], str],
        interval_seconds: float = 1.0,
        limit: int = MAX_TELEMETRY_VEHICLES,
        log: Callable[[str], None] | None = None,
    ) -> None:
        self._run_id = run_id
        self._correlation_id = correlation_id
        self._next_sequence = next_sequence
        self._event_id_for = event_id_for
        self._monotonic = monotonic
        self._utc_now_iso = utc_now_iso
        self._interval = interval_seconds
        self._limit = limit
        self._log = log
        self._pending: tuple[float, list[RawVehicleState]] | None = None
        self._last_emit: float | None = None
        self._closed = False

    def offer(
        self, sim_time_seconds: float, states: Sequence[RawVehicleState]
    ) -> dict[str, Any] | None:
        """Stores the snapshot (replacing any pending one as a whole), then polls."""
        if self._closed:
            return None
        self._pending = (sim_time_seconds, list(states))
        return self.poll()

    def poll(self) -> dict[str, Any] | None:
        if self._closed or self._pending is None:
            return None
        now = self._monotonic()
        if self._last_emit is not None and now - self._last_emit < self._interval:
            return None
        sim_time, states = self._pending
        self._pending = None
        self._last_emit = now
        selected = select_vehicles(states, self._limit)
        occurred_at = self._utc_now_iso()
        # Dry run with the largest sequence, so a sample that cannot be built does not burn one.
        probe = build_telemetry_event(
            run_id=self._run_id,
            correlation_id=self._correlation_id,
            sequence=_MAX_SAFE_SEQUENCE,
            event_id=self._event_id_for(_MAX_SAFE_SEQUENCE),
            occurred_at=occurred_at,
            sim_time_seconds=sim_time,
            vehicles=selected,
        )
        if probe.event is None:
            self._note("TELEMETRY_INVALID", 0)
            return None
        if probe.trimmed:
            selected = selected[: len(selected) - probe.trimmed]
            self._note("TELEMETRY_TRIMMED", probe.trimmed)
        sequence = self._next_sequence()
        built = build_telemetry_event(
            run_id=self._run_id,
            correlation_id=self._correlation_id,
            sequence=sequence,
            event_id=self._event_id_for(sequence),
            occurred_at=occurred_at,
            sim_time_seconds=sim_time,
            vehicles=selected,
        )
        if built.event is None:
            self._note("TELEMETRY_INVALID", 0)
            return None
        return built.event

    def close(self) -> None:
        self._closed = True
        self._pending = None

    def _note(self, code: str, count: int) -> None:
        if self._log is None:
            return
        try:
            self._log(f'{{"event":"{code}","runId":"{self._run_id}","count":{count}}}')
        except Exception:  # noqa: BLE001
            pass
