import hashlib
from typing import Any

from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import MAX_MQTT_PAYLOAD_BYTES, MAX_TELEMETRY_VEHICLES
from simtj_contracts.canonical_json import canonical_json
from simtj_realtime import RawVehicleState, TelemetryCoalescer
from simtj_realtime.telemetry import build_telemetry_event, select_vehicles

CORR = "99999999-9999-4999-8999-999999999999"


def vehicle(i: int, id_len: int = 8) -> RawVehicleState:
    vid = (f"v{i}" + "x" * id_len)[:id_len] if id_len > 4 else f"v{i}"
    return RawVehicleState(vid, -117.0 + i * 1e-4, 32.5, 13.456, 275.55)


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def coalescer(clock: Clock, counter: list[int], **kw: Any) -> TelemetryCoalescer:
    def next_sequence() -> int:
        counter[0] += 1
        return counter[0]

    return TelemetryCoalescer(
        run_id="run-zonario01",
        correlation_id=CORR,
        next_sequence=next_sequence,
        event_id_for=lambda seq: f"ev-{seq:06d}",
        monotonic=clock,
        utc_now_iso=lambda: "2026-11-01T09:02:30Z",
        **kw,
    )


def test_three_offers_in_one_second_emit_one_event() -> None:
    clock, counter = Clock(), [0]
    c = coalescer(clock, counter)
    first = c.offer(1.0, [vehicle(1)])
    clock.now = 0.3
    assert c.offer(2.0, [vehicle(2)]) is None
    clock.now = 0.6
    assert c.offer(3.0, [vehicle(3)]) is None
    assert first is not None
    assert counter[0] == 1  # only an emitted event takes a sequence
    clock.now = 1.0
    second = c.poll()
    assert second is not None
    assert second["sample"]["simTimeSeconds"] == 3.0  # the latest snapshot, as a whole
    assert second["sequence"] == 2


def test_600_vehicle_snapshot_is_cut_to_200() -> None:
    clock, counter = Clock(), [0]
    event = coalescer(clock, counter).offer(5.0, [vehicle(i) for i in range(600)])
    assert event is not None
    assert len(event["sample"]["vehicles"]) == MAX_TELEMETRY_VEHICLES == 200


def test_rounding_and_heading_wrap() -> None:
    clock, counter = Clock(), [0]
    v = RawVehicleState("v1", -117.123456789, 32.5, 13.456, 359.96)
    event = coalescer(clock, counter).offer(1.0, [v])
    assert event is not None
    out = event["sample"]["vehicles"][0]
    assert out["position"] == [-117.123457, 32.5]
    assert out["speedMps"] == 13.46
    assert out["headingDeg"] == 0.0


def test_close_stops_everything() -> None:
    clock, counter = Clock(), [0]
    c = coalescer(clock, counter)
    c.offer(1.0, [vehicle(1)])
    c.close()
    clock.now = 10.0
    assert c.offer(2.0, [vehicle(2)]) is None
    assert c.poll() is None


def test_invalid_sample_is_dropped_without_burning_a_sequence() -> None:
    clock, counter = Clock(), [0]
    logs: list[str] = []
    c = coalescer(clock, counter, log=logs.append)
    bad = RawVehicleState("v1", 500.0, 32.5, 1.0, 10.0)  # longitude out of range
    assert c.offer(1.0, [bad]) is None
    assert counter[0] == 0
    assert "TELEMETRY_INVALID" in logs[0]


def test_selection_is_lowest_hash_with_last_duplicate_winning() -> None:
    states = [RawVehicleState("a", 0, 0, 1, 1), RawVehicleState("a", 1, 1, 2, 2)]
    assert select_vehicles(states) == [states[1]]
    many = [RawVehicleState(f"id{i}", 0, 0, 0, 0) for i in range(300)]
    expected = sorted((hashlib.sha256(s.vehicle_id.encode()).digest(), s.vehicle_id) for s in many)
    got = [
        (hashlib.sha256(s.vehicle_id.encode()).digest(), s.vehicle_id)
        for s in select_vehicles(many)
    ]
    assert got == expected[:200]


def test_200_vehicles_with_128_char_ids_fit_in_one_message(capsys: Any) -> None:
    vehicles = [
        RawVehicleState((f"{i:03d}" + "z" * 125)[:128], -117.1, 32.5, 99.99, 359.9)
        for i in range(200)
    ]
    build = build_telemetry_event(
        run_id="run-" + "a" * 48,
        correlation_id=CORR,
        sequence=9_007_199_254_740_991,
        event_id="ev-" + "9" * 40,
        occurred_at="2026-11-01T09:02:30Z",
        sim_time_seconds=86_400.0,
        vehicles=vehicles,
    )
    assert build.event is not None and build.trimmed == 0
    size = len(canonical_json(build.event).encode())
    assert size <= MAX_MQTT_PAYLOAD_BYTES
    assert parse_contract("RunEvent", build.event).ok
    with capsys.disabled():
        print(f"\nMEASURED worst-case telemetry event (200 vehicles, 128-char IDs): {size} bytes")


def test_oversize_sample_is_trimmed_from_the_end(monkeypatch: Any) -> None:
    # At 200 vehicles the contract makes oversize impossible (DC-3), so the trim path is driven
    # by lowering the module's byte limit.
    monkeypatch.setattr("simtj_realtime.telemetry.MAX_MQTT_PAYLOAD_BYTES", 20_000)
    vehicles = [
        RawVehicleState((f"{i:03d}" + "z" * 125)[:128], -117.1, 32.5, 1.0, 1.0) for i in range(200)
    ]
    build = build_telemetry_event(
        run_id="run-trim",
        correlation_id=CORR,
        sequence=1,
        event_id="ev-1",
        occurred_at="2026-11-01T09:02:30Z",
        sim_time_seconds=1.0,
        vehicles=vehicles,
    )
    assert build.event is not None
    assert build.trimmed > 0
    kept = build.event["sample"]["vehicles"]
    assert len(kept) + build.trimmed == 200
    assert [v["vehicleId"] for v in kept] == [v.vehicle_id for v in vehicles[: len(kept)]]
    assert len(canonical_json(build.event).encode()) <= 20_000
