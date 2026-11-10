from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import MAX_MQTT_PAYLOAD_BYTES, MAX_TELEMETRY_VEHICLES
from simtj_contracts.canonical_json import canonical_json
from simtj_realtime import RawVehicleState, TelemetryCoalescer

SUMO_ALPHABET = st.characters(min_codepoint=0x21, max_codepoint=0x7E, exclude_characters="/")


@st.composite
def snapshots(draw: st.DrawFn) -> list[RawVehicleState]:
    """Up to 600 states, IDs up to 128 characters; duplicates arise from a small index space."""
    count = draw(st.integers(min_value=0, max_value=600))
    id_len = draw(st.integers(min_value=1, max_value=128))
    fill = draw(SUMO_ALPHABET)
    modulus = draw(st.integers(min_value=1, max_value=700))
    base = draw(
        st.tuples(
            st.floats(min_value=-117.1, max_value=-116.6, allow_nan=False),
            st.floats(min_value=32.3, max_value=32.55, allow_nan=False),
            st.floats(min_value=0, max_value=100, allow_nan=False, exclude_max=True),
            st.floats(min_value=0, max_value=359.99, allow_nan=False),
        )
    )
    states = []
    for i in range(count):
        vid = (str(i % modulus) + fill * id_len)[:id_len]
        states.append(RawVehicleState(vid, base[0], base[1], base[2], base[3]))
    return states


def test_property_15_every_telemetry_event_is_bounded_and_valid() -> None:
    """Feature: realtime-mqtt, Property 15: Every telemetry event is bounded and valid.

    Validates: Requirements 5.3
    """

    @given(snapshots(), st.floats(min_value=0, max_value=86_400, allow_nan=False))
    def run(states: list[RawVehicleState], sim_time: float) -> None:
        sequences = [0]

        def next_sequence() -> int:
            sequences[0] += 1
            return sequences[0]

        c = TelemetryCoalescer(
            run_id="run-prop15",
            correlation_id="99999999-9999-4999-8999-999999999999",
            next_sequence=next_sequence,
            event_id_for=lambda s: f"ev-{s}",
            monotonic=lambda: 0.0,
            utc_now_iso=lambda: "2026-11-01T09:02:30Z",
        )
        event = c.offer(sim_time, states)
        if event is None:
            assert sequences[0] == 0
            return
        assert parse_contract("RunEvent", event).ok
        assert len(canonical_json(event).encode()) <= MAX_MQTT_PAYLOAD_BYTES
        vehicles = event["sample"]["vehicles"]
        assert len(vehicles) <= MAX_TELEMETRY_VEHICLES
        ids = [v["vehicleId"] for v in vehicles]
        assert len(set(ids)) == len(ids)
        assert len(ids) == min(len({s.vehicle_id for s in states}), MAX_TELEMETRY_VEHICLES)
        assert all(v["headingDeg"] < 360 for v in vehicles)

    run()
