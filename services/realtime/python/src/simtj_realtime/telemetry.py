"""Telemetry_Coalescer (Requirement 5; design RT-13; ADR-013, DC-45).

Turns the runner's raw vehicle states into one multi-part sample per interval: EVERY vehicle is
sent, split over ``run.telemetry`` events (parts) that share ``simTimeSeconds`` and take
consecutive sequences. Each part holds at most ``MAX_TELEMETRY_VEHICLES_PER_PART`` vehicles and
stays inside ``MAX_MQTT_PAYLOAD_BYTES``. It only builds events; the runner passes each one, in
order, to ``RunEventPublisher.publish``. The runner creates it on entering ``RUNNING``, calls
``poll()`` between TraCI batches and calls ``close()`` before ``FINALIZING`` (X-09).
"""

import hashlib
import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any

from simtj_contracts import (
    MAX_MQTT_PAYLOAD_BYTES,
    MAX_TELEMETRY_PARTS,
    MAX_TELEMETRY_VEHICLES_PER_PART,
    parse_contract,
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
    vehicle_type: str | None = None


@dataclass(frozen=True)
class TelemetryBuild:
    """Result of ``build_telemetry_events``: the parts in order, or none with ``invalid`` set.

    ``trimmed`` counts vehicles dropped because the sample needed more than
    ``MAX_TELEMETRY_PARTS`` parts.
    """

    events: list[dict[str, Any]] = field(default_factory=list)
    trimmed: int = 0
    invalid: bool = False


def vehicle_rank_key(vehicle_id: str) -> bytes:
    """SHA-256 digest of the UTF-8 vehicle ID: the stable ordering key."""
    return hashlib.sha256(vehicle_id.encode("utf-8")).digest()


def select_vehicles(
    states: Sequence[RawVehicleState], limit: int | None = None
) -> list[RawVehicleState]:
    """Last duplicate wins, ascending SHA-256, ties by ``vehicle_id``. No cap unless ``limit``."""
    unique: dict[str, RawVehicleState] = {}
    for state in states:
        unique[state.vehicle_id] = state
    ranked = sorted(unique.values(), key=lambda s: (vehicle_rank_key(s.vehicle_id), s.vehicle_id))
    return ranked if limit is None else ranked[:limit]


def _heading(value: float) -> float:
    rounded = round(value, 1)
    return 0.0 if rounded == 360.0 else rounded


def _vehicle_wire(v: RawVehicleState) -> dict[str, Any]:
    wire: dict[str, Any] = {
        "vehicleId": v.vehicle_id,
        "position": [round(v.lon, 6), round(v.lat, 6)],
        "speedMps": round(v.speed_mps, 2),
        "headingDeg": _heading(v.heading_deg),
    }
    if v.vehicle_type is not None:
        wire["vehicleType"] = v.vehicle_type
    return wire


def _document(
    *,
    run_id: str,
    correlation_id: str,
    sequence: int,
    event_id: str,
    occurred_at: str,
    sim_time_seconds: float,
    part: int,
    part_count: int,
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
            "part": part,
            "partCount": part_count,
            "vehicles": [_vehicle_wire(v) for v in vehicles],
        },
    }


def _valid(doc: dict[str, Any]) -> bool:
    return parse_contract("RunEvent", doc).ok


def _size(doc: dict[str, Any]) -> int:
    return len(canonical_json(doc).encode("utf-8"))


def _chunks(vehicles: Sequence[RawVehicleState], per_part: int) -> list[Sequence[RawVehicleState]]:
    if not vehicles:
        return [[]]
    return [vehicles[i : i + per_part] for i in range(0, len(vehicles), per_part)]


def build_telemetry_events(
    *,
    run_id: str,
    correlation_id: str,
    sequence_for: Callable[[int], int],
    event_id_for: Callable[[int], str],
    occurred_at: str,
    sim_time_seconds: float,
    vehicles: Sequence[RawVehicleState],
) -> TelemetryBuild:
    """Rounds and normalizes (RT-13), splits into parts, validates and measures every part.

    ``sequence_for(i)`` gives the sequence of the 0-based part ``i``. Parts hold at most
    ``MAX_TELEMETRY_VEHICLES_PER_PART`` vehicles; a part over ``MAX_MQTT_PAYLOAD_BYTES`` halves the
    part size and the sample is split again. A sample that would need more than
    ``MAX_TELEMETRY_PARTS`` parts loses vehicles from the end and reports them in ``trimmed``. A
    part that fails validation gives ``invalid=True`` (``TELEMETRY_INVALID``).
    """
    if not math.isfinite(sim_time_seconds):
        return TelemetryBuild(invalid=True)
    per_part = MAX_TELEMETRY_VEHICLES_PER_PART
    while True:
        kept = list(vehicles)[: MAX_TELEMETRY_PARTS * per_part]
        chunks = _chunks(kept, per_part)
        docs = [
            _document(
                run_id=run_id,
                correlation_id=correlation_id,
                sequence=sequence_for(i),
                event_id=event_id_for(sequence_for(i)),
                occurred_at=occurred_at,
                sim_time_seconds=sim_time_seconds,
                part=i + 1,
                part_count=len(chunks),
                vehicles=chunk,
            )
            for i, chunk in enumerate(chunks)
        ]
        if not all(_valid(d) for d in docs):
            return TelemetryBuild(invalid=True)
        if all(_size(d) <= MAX_MQTT_PAYLOAD_BYTES for d in docs):
            return TelemetryBuild(events=docs, trimmed=len(vehicles) - len(kept))
        if per_part == 1:
            return TelemetryBuild(invalid=True)
        per_part = max(1, per_part // 2)


class TelemetryCoalescer:
    """At most one sample per ``interval_seconds``, from the latest offered snapshot as a whole.

    ``offer`` and ``poll`` return the parts of that sample in publish order, or ``[]``.
    """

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
        log: Callable[[str], None] | None = None,
    ) -> None:
        self._run_id = run_id
        self._correlation_id = correlation_id
        self._next_sequence = next_sequence
        self._event_id_for = event_id_for
        self._monotonic = monotonic
        self._utc_now_iso = utc_now_iso
        self._interval = interval_seconds
        self._log = log
        self._pending: tuple[float, list[RawVehicleState]] | None = None
        self._last_emit: float | None = None
        self._closed = False

    def offer(
        self, sim_time_seconds: float, states: Sequence[RawVehicleState]
    ) -> list[dict[str, Any]]:
        """Stores the snapshot (replacing any pending one as a whole), then polls."""
        if self._closed:
            return []
        self._pending = (sim_time_seconds, list(states))
        return self.poll()

    def poll(self) -> list[dict[str, Any]]:
        if self._closed or self._pending is None:
            return []
        now = self._monotonic()
        if self._last_emit is not None and now - self._last_emit < self._interval:
            return []
        sim_time, states = self._pending
        self._pending = None
        self._last_emit = now
        selected = select_vehicles(states)
        occurred_at = self._utc_now_iso()

        def build(sequence_for: Callable[[int], int]) -> TelemetryBuild:
            return build_telemetry_events(
                run_id=self._run_id,
                correlation_id=self._correlation_id,
                sequence_for=sequence_for,
                event_id_for=self._event_id_for,
                occurred_at=occurred_at,
                sim_time_seconds=sim_time,
                vehicles=selected,
            )

        # Dry run with the largest sequences, so a sample that cannot be built burns none.
        probe = build(lambda i: _MAX_SAFE_SEQUENCE - i)
        if probe.invalid or not probe.events:
            self._note("TELEMETRY_INVALID", 0)
            return []
        if probe.trimmed:
            self._note("TELEMETRY_TRIMMED", probe.trimmed)
        sequences = [self._next_sequence() for _ in probe.events]
        built = build(lambda i: sequences[i])
        if built.invalid or len(built.events) != len(sequences):
            self._note("TELEMETRY_INVALID", 0)
            return []
        return built.events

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
