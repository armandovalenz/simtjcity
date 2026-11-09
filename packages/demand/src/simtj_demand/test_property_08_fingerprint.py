import json
from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import DemandRequest, parse_contract
from simtj_contracts.validation import to_wire

from simtj_demand.fingerprint import fingerprint_inputs, input_fingerprint, od_inputs_bytes
from simtj_demand.request import DEFAULT_TIME_PROFILE, load_request
from simtj_demand.testing.strategies import valid_demand_cases

BASE = {"generator_version": "0.1.0", "sumo_version": "1.20.0", "vtype_defaults_version": "1.0.0"}


def _fp(req: DemandRequest, **overrides: str) -> str:
    return input_fingerprint(fingerprint_inputs(req, **{**BASE, **overrides}))


def _reverse_keys(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _reverse_keys(value[k]) for k in sorted(value, reverse=True)}
    if isinstance(value, list):
        return [_reverse_keys(v) for v in value]
    return value


@given(case=valid_demand_cases(), data=st.data())
def test_property_8_fingerprint_ignores_ordering_and_sees_every_input(
    case: tuple[DemandRequest, object], data: st.DataObject
) -> None:
    """Feature: synthetic-demand, Property 8: The Input_Fingerprint ignores ordering and sees
    every input.

    Validates: Requirements 2.4, 2.5, 3.5, 11.11
    """
    req, _index = case
    base = _fp(req)
    base_od = od_inputs_bytes(req)

    # Shuffling cells and inputs, and re-ordering raw JSON keys, change nothing.
    shuffled = req.model_copy(
        update={
            "od_matrix": data.draw(st.permutations(list(req.od_matrix))),
            "traffic_inputs": data.draw(st.permutations(list(req.traffic_inputs))),
        }
    )
    assert _fp(shuffled) == base
    assert od_inputs_bytes(shuffled) == base_od
    reordered = load_request(json.dumps(_reverse_keys(to_wire(req))).encode("utf-8"))
    assert _fp(reordered) == base
    assert od_inputs_bytes(reordered) == base_od

    # Changing exactly one input changes the fingerprint.
    profile = req.time_profile
    index = data.draw(st.integers(0, len(profile.slice_shares) - 1))
    share = profile.slice_shares[index]
    shares = list(profile.slice_shares)
    shares[index] = share + 0.001 if share <= 0.5 else share - 0.001
    cell = data.draw(st.integers(0, len(req.od_matrix) - 1))
    cells = list(req.od_matrix)
    cells[cell] = cells[cell].model_copy(
        update={"vehicles_per_hour": cells[cell].vehicles_per_hour + 1}
    )
    changed = {
        "seed": _fp(req.model_copy(update={"seed": req.seed + 1})),
        "vehiclesPerHour": _fp(req.model_copy(update={"od_matrix": cells})),
        "share": _fp(
            req.model_copy(
                update={"time_profile": profile.model_copy(update={"slice_shares": shares})}
            )
        ),
        "zoneSetRevisionId": _fp(req.model_copy(update={"zone_set_revision_id": "zones-other"})),
        "networkRevisionId": _fp(req.model_copy(update={"network_revision_id": "net-other"})),
        "generator": _fp(req, generator_version="0.1.1"),
        "sumo": _fp(req, sumo_version="1.20.1"),
        "vtypes": _fp(req, vtype_defaults_version="1.0.1"),
    }
    if req.traffic_inputs:
        k = data.draw(st.integers(0, len(req.traffic_inputs) - 1))
        inputs = list(req.traffic_inputs)
        current = inputs[k].direction
        inputs[k] = inputs[k].model_copy(
            update={"direction": "SINK" if current == "SOURCE" else "SOURCE"}
        )
        changed["direction"] = _fp(req.model_copy(update={"traffic_inputs": inputs}))
    for name, value in changed.items():
        assert value != base, name

    # An omitted Time_Profile and the spelled-out default share one fingerprint (11.11).
    wire = to_wire(req)
    wire.pop("timeProfile")
    omitted = DemandRequest.model_validate(wire)
    wire["timeProfile"] = to_wire(DEFAULT_TIME_PROFILE)
    spelled = DemandRequest.model_validate(wire)
    assert _fp(omitted) == _fp(spelled)
    assert od_inputs_bytes(omitted) == od_inputs_bytes(spelled)

    # od-inputs.json parses as a DemandOdInputs and, with the manifest fields, reproduces it.
    stored = json.loads(base_od)
    assert parse_contract("DemandOdInputs", stored).ok
    rebuilt = {
        "networkRevisionId": req.network_revision_id,
        "zoneSetRevisionId": req.zone_set_revision_id,
        "trafficInputs": stored["trafficInputs"],
        "odMatrix": stored["odMatrix"],
        "timeProfile": stored["timeProfile"],
        "seed": req.seed,
        "generator": {"name": "simtj-demand", "version": BASE["generator_version"]},
        "sumoVersion": BASE["sumo_version"],
        "vTypeDefaultsVersion": BASE["vtype_defaults_version"],
    }
    assert input_fingerprint(rebuilt) == base
