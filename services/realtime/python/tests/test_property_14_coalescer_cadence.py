import hashlib
from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_realtime import RawVehicleState, TelemetryCoalescer

SUMO_ALPHABET = st.characters(min_codepoint=0x21, max_codepoint=0x7E, exclude_characters="/")

vehicles = st.builds(
    RawVehicleState,
    vehicle_id=st.text(SUMO_ALPHABET, min_size=1, max_size=6),
    lon=st.floats(min_value=-117.1, max_value=-116.6, allow_nan=False),
    lat=st.floats(min_value=32.3, max_value=32.55, allow_nan=False),
    speed_mps=st.floats(min_value=0, max_value=60, allow_nan=False),
    heading_deg=st.floats(min_value=0, max_value=359.9, allow_nan=False),
)
snapshot = st.tuples(
    st.floats(min_value=0, max_value=86_000, allow_nan=False),
    st.lists(vehicles, min_size=1, max_size=300),
)
action = st.one_of(
    st.tuples(st.just("offer"), snapshot),
    st.tuples(st.just("poll"), st.none()),
    st.tuples(st.just("tick"), st.floats(min_value=0, max_value=2.5)),
)


def reference_ids(states: list[RawVehicleState]) -> list[str]:
    """Independent reference: dedupe (last wins), order by SHA-256 hex then id, first 200."""
    unique = {s.vehicle_id: s for s in states}
    order = sorted(unique, key=lambda i: (hashlib.sha256(i.encode()).hexdigest(), i))
    return order[:200]


def test_property_14_coalescer_cadence_and_selection() -> None:
    """Feature: realtime-mqtt, Property 14: The coalescer emits at most once per second with the
    lowest-hash vehicles of the latest snapshot.

    Validates: Requirements 5.1, 5.2
    """

    @given(st.lists(action, max_size=40))
    def run(actions: list[tuple[str, Any]]) -> None:
        now = [0.0]
        sequences = [0]

        def next_sequence() -> int:
            sequences[0] += 1
            return sequences[0]

        c = TelemetryCoalescer(
            run_id="run-prop14",
            correlation_id="99999999-9999-4999-8999-999999999999",
            next_sequence=next_sequence,
            event_id_for=lambda s: f"ev-{s}",
            monotonic=lambda: now[0],
            utc_now_iso=lambda: "2026-11-01T09:02:30Z",
        )
        pending: tuple[float, list[RawVehicleState]] | None = None
        last_emit: float | None = None
        emitted = 0
        for kind, arg in actions:
            event = None
            if kind == "tick":
                now[0] += arg
                continue
            if kind == "offer":
                pending = (arg[0], list(arg[1]))
                event = c.offer(arg[0], arg[1])
            else:
                event = c.poll()
            due = pending is not None and (last_emit is None or now[0] - last_emit >= 1.0)
            if not due:
                assert event is None
                continue
            assert pending is not None
            assert event is not None
            assert event["sample"]["simTimeSeconds"] == pending[0]
            assert [v["vehicleId"] for v in event["sample"]["vehicles"]] == reference_ids(
                pending[1]
            )
            if last_emit is not None:
                assert now[0] - last_emit >= 1.0
            last_emit = now[0]
            pending = None
            emitted += 1
            assert event["sequence"] == emitted
        assert sequences[0] == emitted  # no counter value is burned

    run()
