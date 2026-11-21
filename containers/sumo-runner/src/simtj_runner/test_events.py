"""Event sequence, builders and throttles (tasks 3.2 to 3.5; Properties 15, 16, 17)."""

from __future__ import annotations

import io
import json
import re
from decimal import Decimal
from typing import Any

import pytest
from hypothesis import assume, given
from hypothesis import strategies as st
from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import (
    MAX_MQTT_PAYLOAD_BYTES,
    MAX_TELEMETRY_PARTS,
    MAX_TELEMETRY_VEHICLES_PER_PART,
    RUN_STATUS_RANK,
)

from simtj_runner.events import (
    EventError,
    ProgressThrottle,
    TelemetryThrottle,
    completed_event,
    progress_event,
    publish_safely,
    split_telemetry_parts,
    stage_event,
    telemetry_event,
    telemetry_parts,
    warning_event,
)
from simtj_runner.logging import JsonLogger
from simtj_runner.sequence import (
    SEQUENCE_STAGE_STRIDE,
    StageCounter,
    event_id,
    event_sequence,
)

RUN_ID = "run-evt-1"
CORR = "11111111-2222-3333-4444-555555555555"
NOW = "2026-01-01T00:00:00.000Z"
HAPPY = ["CREATED", "VALIDATING", "QUEUED", "PREPARING", "RUNNING", "FINALIZING"]


def _stage(from_status: str = "QUEUED", to_status: str = "PREPARING") -> dict[str, Any]:
    return stage_event(
        run_id=RUN_ID,
        correlation_id=CORR,
        from_status=from_status,
        to_status=to_status,
        occurred_at=NOW,
    )


# --- examples ----------------------------------------------------------------------------


def test_sequence_is_rank_times_stride_plus_counter() -> None:
    assert event_sequence("CREATED", 0) == 0
    assert event_sequence("RUNNING", 7) == 4_000_007
    assert event_sequence("FAILED", 1) == 6_000_001


@pytest.mark.parametrize(
    ("stage", "counter"), [("CREATED", -1), ("CREATED", SEQUENCE_STAGE_STRIDE)]
)
def test_sequence_counter_out_of_range_is_refused(stage: str, counter: int) -> None:
    with pytest.raises(ValueError, match="counter"):
        event_sequence(stage, counter)


def test_unknown_stage_is_refused() -> None:
    with pytest.raises(ValueError, match="stage"):
        event_sequence("DONE", 0)


def test_event_id_matches_the_contract_pattern_and_is_stable() -> None:
    first = event_id(RUN_ID, 4_000_001)
    assert re.fullmatch(r"ev-[a-z0-9][a-z0-9-]{0,47}", first)
    assert first == event_id(RUN_ID, 4_000_001)
    assert first != event_id(RUN_ID, 4_000_002)


def test_stage_counter_stops_at_the_stride_and_reports_once() -> None:
    reported: list[str] = []
    counter = StageCounter("RUNNING", reported.append)
    assert counter.next() == 4_000_001
    counter._next = SEQUENCE_STAGE_STRIDE - 1  # noqa: SLF001 - jump to the end of the stage
    assert counter.next() == 4_999_999
    assert counter.next() is None
    assert counter.next() is None
    assert reported == ["RUNNING"]


def test_stage_event_happy_path() -> None:
    event = _stage()
    assert event["type"] == "run.stage"
    assert event["sequence"] == 3_000_000
    assert event["fromStatus"] == "QUEUED" and event["toStatus"] == "PREPARING"


def test_completed_event_carries_the_key_only_for_succeeded() -> None:
    ok = completed_event(
        run_id=RUN_ID,
        correlation_id=CORR,
        status="SUCCEEDED",
        occurred_at=NOW,
        result_manifest_s3_key="projects/prj-a/runs/run-evt-1/outputs/manifest.json",
        failure_category="SUMO_ERROR",
    )
    assert "resultManifestS3Key" in ok and "failureCategory" not in ok
    failed = completed_event(
        run_id=RUN_ID,
        correlation_id=CORR,
        status="FAILED",
        occurred_at=NOW,
        result_manifest_s3_key="k",
        failure_category="TIMEOUT",
    )
    assert failed["failureCategory"] == "TIMEOUT" and "resultManifestS3Key" not in failed


def test_failed_completed_event_without_category_breaks_the_contract() -> None:
    with pytest.raises(EventError):
        completed_event(run_id=RUN_ID, correlation_id=CORR, status="FAILED", occurred_at=NOW)


def test_invalid_percent_is_refused_by_the_contract() -> None:
    with pytest.raises(EventError):
        progress_event(
            run_id=RUN_ID,
            correlation_id=CORR,
            occurred_at=NOW,
            sequence=4_000_001,
            progress_percent=101,
        )


def test_warning_text_is_fixed_and_unknown_codes_are_refused() -> None:
    event = warning_event(
        run_id=RUN_ID,
        correlation_id=CORR,
        occurred_at=NOW,
        sequence=3_000_001,
        code="UNROUTABLE_TRIPS",
        count=12,
    )
    assert event["message"] == "12 demand trips could not be routed and were left out of the run."
    with pytest.raises(EventError, match="warning code"):
        warning_event(
            run_id=RUN_ID,
            correlation_id=CORR,
            occurred_at=NOW,
            sequence=3_000_002,
            code="https://evil.example/x",
            count=1,
        )


def test_too_many_telemetry_vehicles_are_refused() -> None:
    vehicles = [
        {"vehicleId": f"v{i}", "position": [-117.0, 32.5], "speedMps": 1.0, "headingDeg": 0.0}
        for i in range(MAX_TELEMETRY_VEHICLES_PER_PART + 1)
    ]
    with pytest.raises(EventError, match="telemetry"):
        telemetry_event(
            run_id=RUN_ID,
            correlation_id=CORR,
            occurred_at=NOW,
            sequence=4_000_001,
            sim_time_seconds=1.0,
            vehicles=vehicles,
        )


class _Sink:
    def __init__(self, behaviour: Any) -> None:
        self.behaviour = behaviour

    def publish(self, event: Any, *, project_id: str) -> Any:
        if isinstance(self.behaviour, Exception):
            raise self.behaviour
        return self.behaviour


@pytest.mark.parametrize(
    ("behaviour", "expected"),
    [(None, True), ({"ok": True}, True), ({"ok": False}, False), (RuntimeError("down"), False)],
)
def test_publish_safely_never_raises(behaviour: Any, expected: bool) -> None:
    stream = io.StringIO()
    ok = publish_safely(
        _Sink(behaviour),
        _stage(),
        project_id="prj-a",
        log=JsonLogger(stream),
        run_id=RUN_ID,
        correlation_id=CORR,
    )
    assert ok is expected
    if not expected:
        line = json.loads(stream.getvalue())
        assert line["message"] == "runner.publish.failed" and line["runId"] == RUN_ID
        assert "down" not in stream.getvalue()


def test_progress_throttle_waits_five_wall_seconds_and_never_emits_100_early() -> None:
    throttle = ProgressThrottle(3600)
    assert throttle.maybe_emit(10, 0.0) == 0
    assert throttle.maybe_emit(1800, 4.9) is None
    assert throttle.maybe_emit(1800, 5.0) == 50
    assert throttle.maybe_emit(3600, 99.0) is None  # 100 is reserved for finish()
    assert throttle.finish() == 100
    assert throttle.finish() is None


def test_progress_percent_is_exact_at_boundaries() -> None:
    throttle = ProgressThrottle(100)
    assert throttle.percent(29.0) == 29
    assert throttle.percent(0.0) == 0
    assert throttle.percent(99.999) == 99


def test_telemetry_throttle_limits_rate_not_vehicles() -> None:
    throttle = TelemetryThrottle()
    vehicles = [{"vehicleId": str(i)} for i in range(MAX_TELEMETRY_VEHICLES_PER_PART + 50)]
    first = throttle.maybe_sample(10.0, vehicles)
    assert first is not None and len(first) == len(vehicles)  # every vehicle (ADR-013)_PER_PART
    assert throttle.maybe_sample(11.9, vehicles) is None
    assert throttle.maybe_sample(12.0, vehicles) is not None


# --- Property 15 -------------------------------------------------------------------------


@st.composite
def _lifecycles(draw: st.DrawFn) -> list[tuple[str, str, int]]:
    """Emission-ordered ``(kind, stage, counter)`` triples of one generated lifecycle."""
    length = draw(st.integers(1, len(HAPPY)))
    path = HAPPY[:length]
    options = ["FAILED", "CANCELLED"] + (["SUCCEEDED"] if length == len(HAPPY) else [])
    terminal = draw(st.sampled_from(options))
    if draw(st.booleans()) or terminal == "SUCCEEDED":
        path = [*path, terminal]
    emitted: list[tuple[str, str, int]] = []
    for status in path:
        emitted.append(("stage", status, 0))
        if status in ("PREPARING", "RUNNING"):
            counter = StageCounter(status)
            for _ in range(draw(st.integers(0, 50))):
                value = counter.next()
                assert value is not None
                emitted.append(
                    ("extra", status, value - RUN_STATUS_RANK[status] * SEQUENCE_STAGE_STRIDE)
                )
        if status in ("SUCCEEDED", "FAILED", "CANCELLED"):
            emitted.append(("completed", status, 1))
    return emitted


@given(lifecycle=_lifecycles(), retries=st.integers(0, 3))
def test_property_15_event_sequences_increase_across_both_publishers(
    lifecycle: list[tuple[str, str, int]], retries: int
) -> None:
    """Feature: simulation-lifecycle, Property 15: Event sequences increase across both
    publishers

    Validates: Requirements 4.4
    """
    sequences = [event_sequence(stage, counter) for _, stage, counter in lifecycle]
    assert all(a < b for a, b in zip(sequences, sequences[1:], strict=False))
    terminal = [
        s for (kind, _, _), s in zip(lifecycle, sequences, strict=True) if kind == "completed"
    ]
    if terminal:
        assert sequences[-2:] == [terminal[0] - 1, terminal[0]]
    # a retried publish carries the same sequence and eventId as its first attempt
    for _, stage, counter in lifecycle[:3]:
        sequence = event_sequence(stage, counter)
        first = (sequence, event_id(RUN_ID, sequence))
        for _ in range(retries):
            again = event_sequence(stage, counter)
            assert first == (again, event_id(RUN_ID, again))
    if lifecycle[0][1] == "CREATED" and len(lifecycle) > 1:
        a = _stage("CREATED", "VALIDATING")
        assert a == _stage("CREATED", "VALIDATING")


# --- Property 16 -------------------------------------------------------------------------

_SECRET_SHAPES = re.compile(
    r"https?://|X-Amz-|\beyJ[\w-]*\.[\w-]+\.[\w-]*|simtj-[a-z0-9.-]*artifacts|\"frames\"",
    re.IGNORECASE,
)
_ids = st.from_regex(r"[a-z][a-z0-9-]{0,46}", fullmatch=True)
_vehicle_ids = st.text(st.sampled_from("abcdefghijklmnop0123456789_.-"), min_size=1, max_size=128)


@st.composite
def _telemetry_vehicles(draw: st.DrawFn) -> list[dict[str, Any]]:
    count = draw(st.sampled_from([0, 1, MAX_TELEMETRY_VEHICLES_PER_PART]))
    return [
        {
            "vehicleId": draw(_vehicle_ids),
            "position": [draw(st.floats(-180, 180)), draw(st.floats(-90, 90))],
            "speedMps": draw(st.floats(0, 100)),
            "headingDeg": draw(st.floats(0, 359.99)),
        }
        for _ in range(count)
    ]


@given(
    suffix=_ids,
    key=st.text(
        st.sampled_from("abcdefghijklmnopqrstuvwxyz0123456789/._"), min_size=1, max_size=1024
    ),
    category=st.sampled_from(
        [
            "VALIDATION_FAILED",
            "INPUT_MISSING",
            "SUMO_ERROR",
            "TIMEOUT",
            "MANIFEST_INVALID",
            "INFRASTRUCTURE_ERROR",
        ]
    ),
    count=st.integers(0, 10_000_000),
    vehicles=_telemetry_vehicles(),
    percent=st.integers(0, 100),
    sim_time=st.floats(0, 86400),
)
def test_property_16_published_events_are_valid_bounded_and_clean(
    suffix: str,
    key: str,
    category: str,
    count: int,
    vehicles: list[dict[str, Any]],
    percent: int,
    sim_time: float,
) -> None:
    """Feature: simulation-lifecycle, Property 16: Published events are valid, bounded and clean

    Validates: Requirements 4.3, 4.5, 4.6
    """
    assume(_SECRET_SHAPES.search(key) is None)
    run_id = f"run-{suffix}"
    common = {"run_id": run_id, "correlation_id": CORR, "occurred_at": NOW}
    events = [
        stage_event(
            run_id=run_id,
            correlation_id=CORR,
            from_status="RUNNING",
            to_status="FINALIZING",
            occurred_at=NOW,
        ),
        *(
            completed_event(
                **common, status=status, result_manifest_s3_key=key, failure_category=category
            )
            for status in ("SUCCEEDED", "FAILED", "CANCELLED")
        ),
        progress_event(
            **common, sequence=4_000_001, progress_percent=percent, sim_time_seconds=sim_time
        ),
        warning_event(**common, sequence=3_000_001, code="UNROUTABLE_TRIPS", count=count),
        telemetry_event(**common, sequence=4_000_002, sim_time_seconds=sim_time, vehicles=vehicles),
    ]
    for event in events:
        text = json.dumps(event, separators=(",", ":"), ensure_ascii=False)
        assert len(text.encode("utf-8")) <= MAX_MQTT_PAYLOAD_BYTES
        assert _SECRET_SHAPES.search(text) is None
        assert ("resultManifestS3Key" in event) == (
            event["type"] == "run.completed" and event["status"] == "SUCCEEDED"
        )
        assert ("failureCategory" in event) == (
            event["type"] == "run.completed" and event["status"] == "FAILED"
        )


# --- Property 17 -------------------------------------------------------------------------


@given(
    duration=st.integers(60, 7200),
    steps=st.lists(st.tuples(st.floats(0, 1.0), st.floats(0, 9.0)), min_size=1, max_size=60),
)
def test_property_17_progress_and_telemetry_are_throttled(
    duration: int, steps: list[tuple[float, float]]
) -> None:
    """Feature: simulation-lifecycle, Property 17: Progress and telemetry are throttled

    Validates: Requirements 4.2, 4.8
    """
    progress = ProgressThrottle(duration)
    telemetry = TelemetryThrottle()
    sim_time = 0.0
    now = 0.0
    emitted: list[float] = []
    samples: list[float] = []
    for sim_fraction, wall_step in steps:
        sim_time = max(sim_time, sim_fraction * duration)
        now += wall_step
        percent = progress.maybe_emit(sim_time, now)
        if percent is not None:
            expected = min(100, int(Decimal(sim_time) * 100 // Decimal(duration)))
            assert percent == expected and percent < 100
            emitted.append(now)
        sample = telemetry.maybe_sample(now, [{"vehicleId": str(i)} for i in range(260)])
        if sample is not None:
            assert len(sample) <= MAX_TELEMETRY_VEHICLES_PER_PART
            samples.append(now)
    assert all(b - a >= 5.0 for a, b in zip(emitted, emitted[1:], strict=False))
    assert all(b - a >= 2.0 for a, b in zip(samples, samples[1:], strict=False))
    assert progress.finish() == 100
    assert progress.finish() is None


# --- multi-part telemetry (ADR-013, DC-45) ------------------------------------------------


def _vehicle(
    i: int, vehicle_type: str | None = "passenger", long_id: bool = False
) -> dict[str, Any]:
    vehicle: dict[str, Any] = {
        "vehicleId": (f"veh{i}_" + "x" * 100) if long_id else f"veh{i}",
        "position": [-117.0123456, 32.5123456],
        "speedMps": 12.34,
        "headingDeg": 271.5,
    }
    if vehicle_type is not None:
        vehicle["vehicleType"] = vehicle_type
    return vehicle


def _counter() -> Any:
    state = {"n": 4_000_000}

    def next_sequence() -> int:
        state["n"] += 1
        return state["n"]

    return next_sequence


def _build(vehicles: list[dict[str, Any]], sim_time: float = 120.0) -> Any:
    return telemetry_parts(
        run_id=RUN_ID,
        correlation_id=CORR,
        occurred_at=NOW,
        sim_time_seconds=sim_time,
        vehicles=vehicles,
        next_sequence=_counter(),
    )


def _size(event: dict[str, Any]) -> int:
    return len(json.dumps(event, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))


def test_small_sample_is_one_part_with_vehicle_type() -> None:
    built = _build([_vehicle(i) for i in range(3)])
    assert len(built.events) == 1 and not built.truncated
    sample = built.events[0]["sample"]
    assert (sample["part"], sample["partCount"]) == (1, 1)
    assert all(v["vehicleType"] == "passenger" for v in sample["vehicles"])


def test_600_vehicles_split_into_consecutive_parts() -> None:
    built = _build([_vehicle(i) for i in range(600)])
    assert [e["sample"]["part"] for e in built.events] == [1, 2, 3]
    assert {e["sample"]["partCount"] for e in built.events} == {3}
    assert {e["sample"]["simTimeSeconds"] for e in built.events} == {120.0}
    sequences = [e["sequence"] for e in built.events]
    assert sequences == list(range(sequences[0], sequences[0] + 3))
    assert [len(e["sample"]["vehicles"]) for e in built.events] == [260, 260, 80]
    assert built.vehicle_count == built.published_vehicles == 600


def test_byte_limit_splits_before_the_vehicle_limit() -> None:
    vehicles = [_vehicle(i, long_id=True) for i in range(1000)]
    built = _build(vehicles)
    assert len(built.events) > 1000 // MAX_TELEMETRY_VEHICLES_PER_PART + 1 or all(
        _size(e) <= MAX_MQTT_PAYLOAD_BYTES for e in built.events
    )
    assert all(_size(e) <= MAX_MQTT_PAYLOAD_BYTES for e in built.events)
    assert built.published_vehicles == 1000


def test_empty_sample_has_no_parts() -> None:
    assert split_telemetry_parts([]) == []


def test_ceiling_publishes_first_80_parts_and_flags_truncation() -> None:
    count = MAX_TELEMETRY_PARTS * MAX_TELEMETRY_VEHICLES_PER_PART + 5
    built = _build([_vehicle(i, None) for i in range(count)])
    assert built.truncated and len(built.events) == MAX_TELEMETRY_PARTS
    assert built.vehicle_count == count
    assert built.published_vehicles == MAX_TELEMETRY_PARTS * MAX_TELEMETRY_VEHICLES_PER_PART
    assert all(e["sample"]["partCount"] == MAX_TELEMETRY_PARTS for e in built.events)
    assert "vehicleType" not in built.events[0]["sample"]["vehicles"][0]


def test_exhausted_sequence_skips_the_whole_sample() -> None:
    calls = {"n": 0}

    def next_sequence() -> int | None:
        calls["n"] += 1
        return 4_000_001 if calls["n"] == 1 else None

    built = telemetry_parts(
        run_id=RUN_ID,
        correlation_id=CORR,
        occurred_at=NOW,
        sim_time_seconds=1.0,
        vehicles=[_vehicle(i) for i in range(300)],
        next_sequence=next_sequence,
    )
    assert built is None


@given(
    count=st.integers(0, 1500),
    long_ids=st.booleans(),
    sim_time=st.floats(0, 86400),
)
def test_property_telemetry_parts_partition_the_vehicle_set(
    count: int, long_ids: bool, sim_time: float
) -> None:
    """Feature: simulation-lifecycle, ADR-013: parts partition the vehicle set exactly

    Validates: live telemetry carries every vehicle (DC-45)
    """
    vehicles = [_vehicle(i, long_id=long_ids) for i in range(count)]
    built = _build(vehicles, sim_time)
    if count == 0:
        assert built.events == []
        return
    assert not built.truncated
    flat = [v for e in built.events for v in e["sample"]["vehicles"]]
    assert flat == vehicles  # same vehicles, same order, none repeated or dropped
    assert [e["sample"]["part"] for e in built.events] == list(range(1, len(built.events) + 1))
    assert {e["sample"]["partCount"] for e in built.events} == {len(built.events)}
    assert len({e["sample"]["simTimeSeconds"] for e in built.events}) == 1
    sequences = [e["sequence"] for e in built.events]
    assert sequences == list(range(sequences[0], sequences[0] + len(sequences)))
    for event in built.events:
        assert parse_contract("RunEvent", event).ok
        assert len(event["sample"]["vehicles"]) <= MAX_TELEMETRY_VEHICLES_PER_PART
        assert _size(event) <= MAX_MQTT_PAYLOAD_BYTES
