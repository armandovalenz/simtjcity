"""Unit tests for ``request.py`` (task 2.4)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from simtj_contracts import DemandRequest
from simtj_contracts.fixtures import DEMAND_DRAFT_FIXTURES_DIR
from simtj_contracts.validation import to_wire

from simtj_demand.request import (
    DEFAULT_TIME_PROFILE,
    apply_default_time_profile,
    load_request,
)


def base_request(**overrides: Any) -> dict[str, Any]:
    doc: dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "projectId": "prj-test",
        "networkRevisionId": "net-0001",
        "zoneSetRevisionId": "zones-0001",
        "trafficInputs": [],
        "odMatrix": [
            {
                "originZoneId": "zone-centro",
                "destinationZoneId": "zone-otay",
                "vehicleClass": "passenger",
                "vehiclesPerHour": 450,
            }
        ],
        "seed": 1337,
    }
    doc.update(overrides)
    return doc


def load(doc: dict[str, Any]) -> DemandRequest:
    return load_request(json.dumps(doc).encode())


def failing(doc: dict[str, Any]) -> Any:
    from simtj_demand.errors import BuilderError

    with pytest.raises(BuilderError) as info:
        load(doc)
    return info.value


def pairs(err: Any) -> list[tuple[str | None, str]]:
    return [(i.path, i.code) for i in err.issues]


def test_happy_path_returns_demand_request() -> None:
    req = load(base_request())
    assert isinstance(req, DemandRequest)
    assert req.seed == 1337
    assert req.od_matrix[0].vehicles_per_hour == 450


def test_not_json_is_validation_error() -> None:
    from simtj_demand.errors import BuilderError

    with pytest.raises(BuilderError) as info:
        load_request(b"{not json")
    assert info.value.code == "VALIDATION_ERROR"
    assert pairs(info.value) == [("", "INVALID_FORMAT")]


def test_undeclared_synthetic_is_rejected_at_its_path() -> None:
    err = failing(base_request(synthetic=False))
    assert err.code == "VALIDATION_ERROR"
    assert ("/synthetic", "UNDECLARED_PROPERTY") in pairs(err)


def test_undeclared_vtypes_is_rejected_at_its_path() -> None:
    err = failing(base_request(vTypes=[{"id": "x"}]))
    assert err.code == "VALIDATION_ERROR"
    assert ("/vTypes", "UNDECLARED_PROPERTY") in pairs(err)


@pytest.mark.parametrize("seed", [0, 1, 2_147_483_647])
def test_seed_in_range_is_accepted(seed: int) -> None:
    assert load(base_request(seed=seed)).seed == seed


@pytest.mark.parametrize("seed", [-1, 2_147_483_648])
def test_seed_out_of_range_is_rejected(seed: int) -> None:
    err = failing(base_request(seed=seed))
    assert err.code == "VALIDATION_ERROR"
    assert pairs(err) == [("/seed", "OUT_OF_RANGE")]


def test_missing_seed_is_rejected() -> None:
    doc = base_request()
    del doc["seed"]
    err = failing(doc)
    assert pairs(err) == [("/seed", "REQUIRED")]


def test_unsupported_schema_version() -> None:
    err = failing(base_request(schemaVersion="2.0.0"))
    assert err.code == "UNSUPPORTED_SCHEMA_VERSION"
    assert pairs(err) == [("/schemaVersion", "UNSUPPORTED_SCHEMA_VERSION")]


def test_time_window_end_not_after_start() -> None:
    profile = {
        "timeWindow": {"startSeconds": 3600, "endSeconds": 3600},
        "sliceSeconds": 900,
        "sliceShares": [1.0],
    }
    err = failing(base_request(timeProfile=profile))
    assert err.code == "VALIDATION_ERROR"
    assert ("/timeProfile/timeWindow/endSeconds", "OUT_OF_RANGE") in pairs(err)


@pytest.mark.parametrize("value", [-1, 10_001, 0.5])
def test_bad_vehicles_per_hour(value: float) -> None:
    doc = base_request()
    doc["odMatrix"][0]["vehiclesPerHour"] = value
    err = failing(doc)
    assert err.code == "VALIDATION_ERROR"
    assert [p for p, _ in pairs(err)] == ["/odMatrix/0/vehiclesPerHour"]


def test_unknown_vehicle_class_is_invalid_enum() -> None:
    doc = base_request()
    doc["odMatrix"][0]["vehicleClass"] = "hovercraft"
    err = failing(doc)
    assert err.code == "VALIDATION_ERROR"
    assert pairs(err) == [("/odMatrix/0/vehicleClass", "INVALID_ENUM")]


def _bus_cell(origin: str, destination: str) -> dict[str, Any]:
    return {
        "originZoneId": origin,
        "destinationZoneId": destination,
        "vehicleClass": "bus",
        "vehiclesPerHour": 30,
    }


def test_two_bus_cells_give_od_bus_not_allowed_with_two_entries() -> None:
    doc = base_request(odMatrix=[_bus_cell("zone-a", "zone-b"), _bus_cell("zone-b", "zone-a")])
    err = failing(doc)
    assert err.code == "OD_BUS_NOT_ALLOWED"
    assert pairs(err) == [
        ("/odMatrix/0/vehicleClass", "OD_BUS_NOT_ALLOWED"),
        ("/odMatrix/1/vehicleClass", "OD_BUS_NOT_ALLOWED"),
    ]


def test_one_bus_cell_with_negative_volume_is_validation_error_keeping_both() -> None:
    doc = base_request(
        odMatrix=[
            _bus_cell("zone-a", "zone-b"),
            {
                "originZoneId": "zone-b",
                "destinationZoneId": "zone-a",
                "vehicleClass": "passenger",
                "vehiclesPerHour": -5,
            },
        ]
    )
    err = failing(doc)
    assert err.code == "VALIDATION_ERROR"
    assert pairs(err) == [
        ("/odMatrix/0/vehicleClass", "OD_BUS_NOT_ALLOWED"),
        ("/odMatrix/1/vehiclesPerHour", "OUT_OF_RANGE"),
    ]


def test_duplicate_od_key_is_reported_at_the_second_entry() -> None:
    cell = base_request()["odMatrix"][0]
    err = failing(base_request(odMatrix=[cell, dict(cell)]))
    assert err.code == "VALIDATION_ERROR"
    assert pairs(err) == [("/odMatrix/1", "DUPLICATE")]


def test_duplicate_traffic_input_edge_id() -> None:
    ti = {"edgeId": "edge-1", "direction": "SOURCE", "zoneId": "zone-a"}
    err = failing(base_request(trafficInputs=[ti, dict(ti)]))
    assert err.code == "VALIDATION_ERROR"
    assert pairs(err) == [("/trafficInputs/1", "DUPLICATE")]


# The shared Demand_Draft fixtures: the schema expectation of each (24.50).
FIXTURE_NAMES = sorted(p.name for p in DEMAND_DRAFT_FIXTURES_DIR.iterdir() if p.is_dir())


def _fixture_request(name: str) -> dict[str, Any]:
    doc = json.loads((DEMAND_DRAFT_FIXTURES_DIR / name / "request.json").read_text())
    doc.setdefault("schemaVersion", "1.0.0")
    doc.setdefault("projectId", "prj-test")
    doc.setdefault("networkRevisionId", "net-0001")
    return doc


def test_fixture_suite_is_present() -> None:
    assert {"valid", "od-bus", "od-bus-mixed", "slice-not-minute-aligned"} <= set(FIXTURE_NAMES)


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_demand_draft_fixture_schema_expectation(name: str) -> None:
    expected = json.loads((DEMAND_DRAFT_FIXTURES_DIR / name / "expected.json").read_text())
    schema = expected["schema"]
    doc = _fixture_request(name)
    if schema.get("ok"):
        assert isinstance(load(doc), DemandRequest)
        return
    err = failing(doc)
    assert [p for p, _ in pairs(err)] == schema["paths"]
    assert {p: c for p, c in pairs(err)} == schema["fieldCodes"]
    # The builder-level code differs from the schema-level one only for all-bus requests.
    expected_builder_code = expected["builder"]["code"]
    assert err.code == expected_builder_code


def test_omitted_time_profile_gets_the_a07_default() -> None:
    req = load(base_request())
    filled = apply_default_time_profile(req)
    wire = to_wire(filled)["timeProfile"]
    assert wire == {
        "timeWindow": {"startSeconds": 25200, "endSeconds": 28800},
        "sliceSeconds": 900,
        "sliceShares": [0.2, 0.3, 0.3, 0.2],
    }
    assert wire == to_wire(DEFAULT_TIME_PROFILE)


def test_explicit_time_profile_is_kept() -> None:
    profile = {
        "timeWindow": {"startSeconds": 0, "endSeconds": 3600},
        "sliceSeconds": 1800,
        "sliceShares": [0.5, 0.5],
    }
    req = load(base_request(timeProfile=profile))
    assert apply_default_time_profile(req) is req
    assert to_wire(req)["timeProfile"] == profile


def test_duplicate_od_key_is_reported_next_to_a_bus_cell_and_a_field_defect() -> None:
    """Counterexample of Property 16: the Contract skips its uniqueness check after a field error.

    Requirement 11.16: an entry for every defect. A ``bus`` cell is not part of the key scan.
    """
    from simtj_demand.errors import BuilderError

    doc = base_request()
    first = doc["odMatrix"][0]
    doc["odMatrix"] = [
        {**first, "vehicleClass": "bus"},
        {**first, "vehicleClass": "bus"},  # two bus cells share a key: two bus entries only
        {**first, "vehicleClass": "taxi"},
        {**first, "vehicleClass": "taxi"},  # duplicate OD_Key
    ]
    with pytest.raises(BuilderError) as caught:
        load_request(json.dumps(doc).encode())
    assert caught.value.code == "VALIDATION_ERROR"
    assert [(i.path, i.code) for i in caught.value.issues] == [
        ("/odMatrix/0/vehicleClass", "OD_BUS_NOT_ALLOWED"),
        ("/odMatrix/1/vehicleClass", "OD_BUS_NOT_ALLOWED"),
        ("/odMatrix/3", "DUPLICATE"),
    ]


def test_share_above_one_still_reports_the_sum_defect_at_slice_shares() -> None:
    """Counterexample of Property 3 (gate G2 clean clone): ``[1.1]`` on one slice.

    The schema stops at ``/timeProfile/sliceShares/0`` (share above ``MAX_SLICE_SHARE``), so
    layer 2 never ran and the sum defect of requirement 11.10 had no entry.
    """
    profile = {
        "timeWindow": {"startSeconds": 25200, "endSeconds": 26100},
        "sliceSeconds": 900,
        "sliceShares": [1.1],
    }
    err = failing(base_request(timeProfile=profile))
    assert err.code == "VALIDATION_ERROR"
    assert pairs(err) == [
        ("/timeProfile/sliceShares", "VALIDATION_ERROR"),
        ("/timeProfile/sliceShares/0", "OUT_OF_RANGE"),
    ]


def test_slice_share_sum_is_not_added_when_the_shares_sum_to_one() -> None:
    doc = base_request(
        timeProfile={
            "timeWindow": {"startSeconds": 25200, "endSeconds": 27000},
            "sliceSeconds": 900,
            "sliceShares": [0.5, 0.5],
        }
    )
    doc["odMatrix"][0]["vehiclesPerHour"] = -1
    err = failing(doc)
    assert pairs(err) == [("/odMatrix/0/vehiclesPerHour", "OUT_OF_RANGE")]
