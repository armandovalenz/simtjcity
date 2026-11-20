import hashlib
from typing import Any

from simtj_contracts import (
    MAX_MQTT_PAYLOAD_BYTES,
    MAX_TELEMETRY_PARTS,
    MAX_TELEMETRY_VEHICLES_PER_PART,
    parse_contract,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_realtime import RawVehicleState, TelemetryCoalescer
from simtj_realtime.telemetry import build_telemetry_events, select_vehicles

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


def test_three_offers_in_one_second_emit_one_sample() -> None:
    clock, counter = Clock(), [0]
    c = coalescer(clock, counter)
    first = c.offer(1.0, [vehicle(1)])
    clock.now = 0.3
    assert c.offer(2.0, [vehicle(2)]) == []
    clock.now = 0.6
    assert c.offer(3.0, [vehicle(3)]) == []
    assert len(first) == 1
    assert counter[0] == 1  # only an emitted part takes a sequence
    clock.now = 1.0
    second = c.poll()
    assert len(second) == 1
    assert second[0]["sample"]["simTimeSeconds"] == 3.0  # the latest snapshot, as a whole
    assert second[0]["sequence"] == 2


def test_600_vehicle_snapshot_is_sent_whole_in_parts() -> None:
    clock, counter = Clock(), [0]
    events = coalescer(clock, counter).offer(5.0, [vehicle(i) for i in range(600)])
    assert len(events) == 3  # ceil(600 / 260)
    assert [e["sample"]["part"] for e in events] == [1, 2, 3]
    assert {e["sample"]["partCount"] for e in events} == {3}
    assert {e["sample"]["simTimeSeconds"] for e in events} == {5.0}
    assert [e["sequence"] for e in events] == [1, 2, 3]  # consecutive
    ids = [v["vehicleId"] for e in events for v in e["sample"]["vehicles"]]
    assert len(ids) == len(set(ids)) == 600
    assert all(len(e["sample"]["vehicles"]) <= MAX_TELEMETRY_VEHICLES_PER_PART for e in events)
    assert all(parse_contract("RunEvent", e).ok for e in events)


def test_empty_snapshot_is_one_empty_part() -> None:
    clock, counter = Clock(), [0]
    events = coalescer(clock, counter).offer(1.0, [])
    assert len(events) == 1
    assert events[0]["sample"]["vehicles"] == []
    assert events[0]["sample"]["part"] == events[0]["sample"]["partCount"] == 1


def test_vehicle_type_is_sent_only_when_set() -> None:
    clock, counter = Clock(), [0]
    typed = RawVehicleState("b1", -117.0, 32.5, 1.0, 1.0, "bus")
    events = coalescer(clock, counter).offer(1.0, [typed, vehicle(2)])
    by_id = {v["vehicleId"]: v for v in events[0]["sample"]["vehicles"]}
    assert by_id["b1"]["vehicleType"] == "bus"
    assert "vehicleType" not in by_id["v2xxxxxx"]
    assert parse_contract("RunEvent", events[0]).ok


def test_rounding_and_heading_wrap() -> None:
    clock, counter = Clock(), [0]
    v = RawVehicleState("v1", -117.123456789, 32.5, 13.456, 359.96)
    events = coalescer(clock, counter).offer(1.0, [v])
    out = events[0]["sample"]["vehicles"][0]
    assert out["position"] == [-117.123457, 32.5]
    assert out["speedMps"] == 13.46
    assert out["headingDeg"] == 0.0


def test_close_stops_everything() -> None:
    clock, counter = Clock(), [0]
    c = coalescer(clock, counter)
    c.offer(1.0, [vehicle(1)])
    c.close()
    clock.now = 10.0
    assert c.offer(2.0, [vehicle(2)]) == []
    assert c.poll() == []


def test_invalid_sample_is_dropped_without_burning_a_sequence() -> None:
    clock, counter = Clock(), [0]
    logs: list[str] = []
    c = coalescer(clock, counter, log=logs.append)
    bad = RawVehicleState("v1", 500.0, 32.5, 1.0, 10.0)  # longitude out of range
    assert c.offer(1.0, [bad]) == []
    assert counter[0] == 0
    assert "TELEMETRY_INVALID" in logs[0]


def test_selection_keeps_every_vehicle_with_last_duplicate_winning() -> None:
    states = [RawVehicleState("a", 0, 0, 1, 1), RawVehicleState("a", 1, 1, 2, 2)]
    assert select_vehicles(states) == [states[1]]
    many = [RawVehicleState(f"id{i}", 0, 0, 0, 0) for i in range(300)]
    expected = sorted((hashlib.sha256(s.vehicle_id.encode()).digest(), s.vehicle_id) for s in many)
    got = [
        (hashlib.sha256(s.vehicle_id.encode()).digest(), s.vehicle_id)
        for s in select_vehicles(many)
    ]
    assert got == expected  # no 200 cap
    assert len(select_vehicles(many, limit=10)) == 10


def _worst_case(n: int) -> list[RawVehicleState]:
    return [
        RawVehicleState((f"{i:05d}" + "z" * 123)[:128], -117.1, 32.5, 99.99, 359.9, "passenger_car")
        for i in range(n)
    ]


def test_full_part_with_128_char_ids_fits_in_one_message(capsys: Any) -> None:
    build = build_telemetry_events(
        run_id="run-" + "a" * 48,
        correlation_id=CORR,
        sequence_for=lambda i: 9_007_199_254_740_991 - i,
        event_id_for=lambda seq: "ev-" + "9" * 40,
        occurred_at="2026-11-01T09:02:30Z",
        sim_time_seconds=86_400.0,
        vehicles=_worst_case(MAX_TELEMETRY_VEHICLES_PER_PART),
    )
    assert len(build.events) == 1 and build.trimmed == 0
    size = len(canonical_json(build.events[0]).encode())
    assert size <= MAX_MQTT_PAYLOAD_BYTES
    assert parse_contract("RunEvent", build.events[0]).ok
    with capsys.disabled():
        print(
            f"\nMEASURED worst-case telemetry part ({MAX_TELEMETRY_VEHICLES_PER_PART} vehicles, "
            f"128-char IDs, vehicleType): {size} bytes of {MAX_MQTT_PAYLOAD_BYTES}"
        )


def test_oversize_part_is_split_again(monkeypatch: Any) -> None:
    # At 260 vehicles the contract keeps a part inside the limit, so the re-split path is driven
    # by lowering the module's byte limit.
    monkeypatch.setattr("simtj_realtime.telemetry.MAX_MQTT_PAYLOAD_BYTES", 20_000)
    vehicles = _worst_case(200)
    build = build_telemetry_events(
        run_id="run-split",
        correlation_id=CORR,
        sequence_for=lambda i: 1 + i,
        event_id_for=lambda seq: f"ev-{seq}",
        occurred_at="2026-11-01T09:02:30Z",
        sim_time_seconds=1.0,
        vehicles=vehicles,
    )
    assert len(build.events) > 1 and build.trimmed == 0
    assert all(len(canonical_json(e).encode()) <= 20_000 for e in build.events)
    ids = [v["vehicleId"] for e in build.events for v in e["sample"]["vehicles"]]
    assert ids == [v.vehicle_id for v in vehicles]


def test_more_than_the_part_ceiling_is_trimmed_and_reported() -> None:
    n = MAX_TELEMETRY_PARTS * MAX_TELEMETRY_VEHICLES_PER_PART + 5
    build = build_telemetry_events(
        run_id="run-big",
        correlation_id=CORR,
        sequence_for=lambda i: 1 + i,
        event_id_for=lambda seq: f"ev-{seq}",
        occurred_at="2026-11-01T09:02:30Z",
        sim_time_seconds=1.0,
        vehicles=[RawVehicleState(f"v{i}", -117.0, 32.5, 1.0, 1.0) for i in range(n)],
    )
    assert len(build.events) == MAX_TELEMETRY_PARTS
    assert build.trimmed == 5
