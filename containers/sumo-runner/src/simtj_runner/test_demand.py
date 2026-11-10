"""Demand checks, trips, routability composition and the gate (tasks 15.1 to 15.3; Properties 3
and 23)."""

from __future__ import annotations

import gzip
import shutil
import subprocess
from fractions import Fraction
from pathlib import Path
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES
from simtj_demand.canonical_xml import parse_xml
from simtj_demand.routability import ClassCounts, RoutabilityReport, check_route_file

from simtj_runner.demand import (
    check_demand_files,
    compose_routability,
    enforce_unroutable_gate,
    requested_trips_of,
    routes_to_trips,
    unroutable_gate,
)
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit

REPO_ROOT = Path(__file__).resolve().parents[4]
DEMAND = REPO_ROOT / "fixtures" / "zona-rio" / "demand"
REFERENCE_NET = REPO_ROOT / "fixtures" / "zona-rio" / "reference" / "network.net.xml.gz"


def _vtypes(entries: list[tuple[str, str]]) -> bytes:
    body = "".join(f'<vType id="{i}" vClass="{c}" length="5.0"/>' for i, c in entries)
    return f"<additional>{body}</additional>".encode()


def _routes(vehicles: list[tuple[str, str]]) -> bytes:
    body = "".join(
        f'<vehicle id="{i}" type="{t}" depart="1.00" departLane="best" departSpeed="max">'
        f'<route edges="a b c"/></vehicle>'
        for i, t in vehicles
    )
    return f"<routes>{body}</routes>".encode()


# --- 15.1 examples -----------------------------------------------------------------------


def test_the_real_demand_fixture_is_accepted() -> None:
    check_demand_files(
        (DEMAND / "vtypes.add.xml").read_bytes(), (DEMAND / "routes.rou.xml").read_bytes()
    )


def test_a_bus_vtype_is_rejected_naming_it() -> None:
    with pytest.raises(RunnerFailure) as raised:
        check_demand_files(_vtypes([("passenger", "passenger"), ("transit", "bus")]), _routes([]))
    failure = raised.value
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert failure.detail_code == "DEMAND_BUS_VTYPE" and failure.code == "OD_BUS_NOT_ALLOWED"
    assert failure.ids == ("transit",) and "transit" in failure.message


def test_an_unknown_vtype_id_and_an_unknown_vehicle_type_are_rejected() -> None:
    with pytest.raises(RunnerFailure) as raised:
        check_demand_files(_vtypes([("simtj_bus", "passenger")]), _routes([]))
    assert raised.value.detail_code == "DEMAND_UNKNOWN_VTYPE"
    assert raised.value.ids == ("simtj_bus",)
    with pytest.raises(RunnerFailure) as raised:
        check_demand_files(_vtypes([("passenger", "passenger")]), _routes([("v7", "bus")]))
    assert raised.value.detail_code == "DEMAND_UNKNOWN_VTYPE" and raised.value.ids == ("v7",)
    with pytest.raises(RunnerFailure):  # a vehicle without a type uses SUMO's default type
        check_demand_files(
            _vtypes([]), b'<routes><vehicle id="x"><route edges="a"/></vehicle></routes>'
        )


def test_unparsable_or_dtd_demand_is_a_validation_failure() -> None:
    with pytest.raises(RunnerFailure) as raised:
        check_demand_files(b"<additional", _routes([]))
    assert raised.value.detail_code == "DEMAND_XML_INVALID"
    with pytest.raises(RunnerFailure):
        check_demand_files(_vtypes([]), b'<!DOCTYPE r [<!ENTITY e "x">]><routes/>')


def test_an_id_that_is_not_a_sumo_id_is_never_echoed() -> None:
    with pytest.raises(RunnerFailure) as raised:
        check_demand_files(_vtypes([("a b/c", "passenger")]), _routes([]))
    assert "a b/c" not in raised.value.message


def test_routes_to_trips_keeps_the_trip_fields_and_the_end_edges() -> None:
    xml = (
        b"<routes>"
        b'<vehicle id="p1" type="passenger" depart="5.00" departLane="best" departSpeed="max" '
        b'fromTaz="z1" toTaz="z2"><route edges="e1 e2 e3"/></vehicle>'
        b'<vehicle id="p2" type="truck" depart="9.00"><route edges="e9"/></vehicle>'
        b'<vehicle id="lost" type="truck" depart="9.50"/></routes>'
    )
    trips = routes_to_trips(xml)
    assert trips == routes_to_trips(xml)  # deterministic
    root = parse_xml(trips)
    assert [t.attrib for t in root] == [
        {"id": "p1", "type": "passenger", "depart": "5.00", "departLane": "best",
         "departSpeed": "max", "from": "e1", "to": "e3"},
        {"id": "p2", "type": "truck", "depart": "9.00", "from": "e9", "to": "e9"},
    ]  # fmt: skip
    assert requested_trips_of(xml) == {"p1": "passenger", "p2": "truck", "lost": "truck"}


# --- Property 23 ---------------------------------------------------------------------------

_ids = st.from_regex(r"[A-Za-z][A-Za-z0-9_.-]{0,15}", fullmatch=True)


@given(
    classes=st.lists(st.sampled_from(VEHICLE_CLASSES), min_size=1, max_size=8, unique=True),
    vehicle_ids=st.lists(_ids, min_size=0, max_size=10, unique=True),
    defect=st.sampled_from(["bus_vtype", "unknown_vtype", "unknown_vehicle", None]),
    odd_name=st.sampled_from(["bus", "simtj_bus", "foo", "Passenger", "taxi2"]),
    position=st.integers(0, 50),
)
def test_property_23_demand_files_with_a_bus_vtype_or_unknown_type_are_rejected(
    classes: list[str], vehicle_ids: list[str], defect: str | None, odd_name: str, position: int
) -> None:
    """Feature: simulation-lifecycle, Property 23: Demand files with a bus vType or unknown
    type are rejected

    Validates: Requirements 3.18
    """
    vtypes = [(c, c) for c in classes]
    vehicles = [(v, classes[(position + i) % len(classes)]) for i, v in enumerate(vehicle_ids)]
    if defect is None:
        check_demand_files(_vtypes(vtypes), _routes(vehicles))
        return
    named = ""
    if defect == "bus_vtype":
        vtypes.insert(position % (len(vtypes) + 1), (odd_name, "bus"))
        named, expected = odd_name, "DEMAND_BUS_VTYPE"
    elif defect == "unknown_vtype":
        vtypes.insert(position % (len(vtypes) + 1), (odd_name, "passenger"))
        named, expected = odd_name, "DEMAND_UNKNOWN_VTYPE"
        if odd_name in VEHICLE_CLASSES:  # "taxi2" etc. are not classes; guard anyway
            return
    else:
        vehicles.insert(position % (len(vehicles) + 1), ("defective", odd_name))
        named, expected = "defective", "DEMAND_UNKNOWN_VTYPE"
    with pytest.raises(RunnerFailure) as raised:
        check_demand_files(_vtypes(vtypes), _routes(vehicles))
    failure = raised.value
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert failure.detail_code == expected
    assert failure.ids == (named,) and named in failure.message


# --- 15.1 / Property 3: routability --------------------------------------------------------


def _report(
    ids: dict[str, str], unroutable: set[str], graph_unknown: bool = False
) -> RoutabilityReport:
    by_class: dict[str, ClassCounts] = {}
    for vehicle_class in VEHICLE_CLASSES:
        of_class = [i for i, c in ids.items() if c == vehicle_class]
        bad = [i for i in of_class if i in unroutable]
        by_class[vehicle_class] = ClassCounts(len(of_class), len(of_class) - len(bad), len(bad))
    total_bad = len([i for i in ids if i in unroutable])
    return RoutabilityReport(
        len(ids),
        len(ids) - total_bad,
        total_bad,
        by_class,
        tuple(sorted(i for i in ids if i in unroutable)),
    )


@st.composite
def _routability_cases(draw: st.DrawFn) -> dict[str, Any]:
    count = draw(st.integers(0, 30))
    requested_ids = {f"t{i}": draw(st.sampled_from(VEHICLE_CLASSES)) for i in range(count)}
    present = {i for i in requested_ids if draw(st.booleans())}  # the others were dropped
    bad_in_candidate = {i for i in present if draw(st.booleans())}
    in_file = {i: requested_ids[i] for i in present}
    return {
        "requested_ids": requested_ids,
        "present": present,
        "requested": _report(requested_ids, set()),
        "candidate": _report(in_file, bad_in_candidate),
        "bad": bad_in_candidate,
    }


_FRACTIONS = st.sampled_from(["0", "0.0", "0.05", "0.1", "0.5", "0.123456", "0.999999", "1", "1.0"])


@given(case=_routability_cases(), limit=_FRACTIONS)
def test_property_3_run_routability_never_loses_a_trip(case: dict[str, Any], limit: str) -> None:
    """Feature: simulation-lifecycle, Property 3: Run routability never loses a trip

    Validates: Requirements 3.11, 3.12, 3.13, 3.19, 3.20
    """
    requested_ids: dict[str, str] = case["requested_ids"]
    result = compose_routability(
        case["requested"],
        case["candidate"],
        requested_ids=requested_ids,
        candidate_ids=case["present"],
    )
    assert (
        set(result.by_vehicle_class) == set(VEHICLE_CLASSES)
        and "bus" not in result.by_vehicle_class
    )
    for counts in result.by_vehicle_class.values():
        assert counts.requested_trips == counts.routed_trips + counts.unroutable_trips
    assert result.requested_trips == sum(
        c.requested_trips for c in result.by_vehicle_class.values()
    )
    assert result.routed_trips == sum(c.routed_trips for c in result.by_vehicle_class.values())
    assert result.unroutable_trips == sum(
        c.unroutable_trips for c in result.by_vehicle_class.values()
    )
    assert result.requested_trips == result.routed_trips + result.unroutable_trips
    routed_ids = case["present"] - case["bad"]
    assert result.unroutable_trip_ids == tuple(sorted(set(requested_ids) - routed_ids))
    assert result.unroutable_trips == len(result.unroutable_trip_ids)

    gate = unroutable_gate(result, limit)
    fraction = (
        Fraction(result.unroutable_trips, result.requested_trips)
        if result.requested_trips
        else Fraction(0)
    )
    assert gate.exceeded == (fraction > Fraction(limit))
    assert gate.warn == (fraction > 0 and not gate.exceeded)
    if gate.exceeded:
        with pytest.raises(RunnerFailure) as raised:
            enforce_unroutable_gate(result, limit)
        failure = raised.value
        assert failure.detail_code == "UNROUTABLE_OVER_LIMIT"
        assert failure.code == "DEMAND_UNROUTABLE_THRESHOLD"
        assert failure.counts == {
            "requestedTrips": result.requested_trips,
            "routedTrips": result.routed_trips,
            "unroutableTrips": result.unroutable_trips,
        }
    else:
        assert enforce_unroutable_gate(result, limit) == gate


def test_gate_boundaries_are_exact() -> None:
    result = compose_routability(
        _report({"a": "passenger", "b": "passenger"}, set()),
        _report({"a": "passenger"}, set()),
        requested_ids={"a": "passenger", "b": "passenger"},
        candidate_ids={"a"},
    )
    assert (result.requested_trips, result.routed_trips, result.unroutable_trips) == (2, 1, 1)
    assert result.unroutable_trip_ids == ("b",)
    assert unroutable_gate(result, "0.5").exceeded is False  # exactly at the limit
    assert unroutable_gate(result, "0.499999").exceeded is True
    assert unroutable_gate(result, "0.5").warn is True
    assert unroutable_gate(result, "1").warn is True


def test_disagreeing_reports_are_a_caller_defect() -> None:
    with pytest.raises(ValueError, match="disagree"):
        compose_routability(
            _report({"a": "passenger"}, set()),
            _report({}, set()),
            requested_ids={"a": "passenger", "z": "truck"},
            candidate_ids=set(),
        )


# --- the real tools on the Zona Río reference ----------------------------------------------


@pytest.mark.sumo
def test_demand_fixture_is_rerouted_on_the_reference_network_with_the_real_duarouter(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    net = tmp_path / "base.net.xml"
    with gzip.open(REFERENCE_NET, "rb") as source, net.open("wb") as target:
        shutil.copyfileobj(source, target)
    routes = (DEMAND / "routes.rou.xml").read_bytes()
    trips = tmp_path / "demand-trips.xml"
    trips.write_bytes(routes_to_trips(routes))
    out = tmp_path / "candidate-routes.rou.xml"
    subprocess.run(
        [sumo_binaries["duarouter"], "--net-file", str(net), "--route-files", str(trips),
         "--additional-files", str(DEMAND / "vtypes.add.xml"), "--output-file", str(out),
         "--vtype-output", str(tmp_path / "discard-vtypes.xml"), "--alternatives-output",
         str(tmp_path / "discard.alt.xml"), "--seed", "42", "--ignore-errors", "true",
         "--routing-algorithm", "dijkstra", "--routing-threads", "0",
         "--weights.random-factor", "1", "--precision", "2", "--write-license", "false",
         "--write-metadata", "false", "--no-step-log", "true", "--xml-validation", "never",
         "--error-log", str(tmp_path / "duarouter.log")],
        check=True, capture_output=True,
    )  # fmt: skip
    requested = check_route_file(routes, net)
    candidate = check_route_file(out.read_bytes(), net)
    result = compose_routability(
        requested,
        candidate,
        requested_ids=requested_trips_of(routes),
        candidate_ids=set(requested_trips_of(out.read_bytes())),
    )
    assert result.requested_trips == 300
    assert result.requested_trips == result.routed_trips + result.unroutable_trips
    assert result.by_vehicle_class["passenger"].requested_trips == 250
    assert result.by_vehicle_class["truck"].requested_trips == 50
    assert result.by_vehicle_class["passenger"].requested_trips == (
        result.by_vehicle_class["passenger"].routed_trips
        + result.by_vehicle_class["passenger"].unroutable_trips
    )
    assert unroutable_gate(result, "0.05").exceeded is False
