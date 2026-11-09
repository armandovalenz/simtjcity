"""Example tests for pipeline.py and the SUMO test support, with the real od2trips and duarouter.

Volumes are synthetic assumptions. Nothing here fakes a SUMO result.
"""

import json
import time
from pathlib import Path

import pytest
import sumolib
from hypothesis import given
from simtj_contracts import DemandRequest, ZoneSet

from simtj_demand.canonical_xml import parse_xml
from simtj_demand.conftest import ZONES_GEOJSON, FixtureNetwork
from simtj_demand.errors import BuilderError
from simtj_demand.pipeline import build_artifacts
from simtj_demand.sumo_tools import SubprocessToolRunner
from simtj_demand.testing.fakes import (
    BlockingToolRunner,
    ExitingToolRunner,
    RecordingToolRunner,
)
from simtj_demand.testing.strategies import PBT_SUMO_MAX_TRIPS, sumo_demand_cases
from simtj_demand.zones import ZoneIndex, effective_zones

pytestmark = pytest.mark.sumo


def _request(seed: int = 7, extra_cells: list[dict] | None = None) -> DemandRequest:
    inputs = [
        {"zoneId": "zone-otay", "edgeId": "-32468211", "direction": "SOURCE"},
        {"zoneId": "zone-san-ysidro-el-chaparral", "edgeId": "-42372151#2", "direction": "SINK"},
    ]
    cells = [
        {"originZoneId": "zone-rio-poniente", "destinationZoneId": "zone-rio-oriente",
         "vehicleClass": "passenger", "vehiclesPerHour": 6},
        {"originZoneId": "zone-otay", "destinationZoneId": "zone-san-ysidro-el-chaparral",
         "vehicleClass": "truck", "vehiclesPerHour": 4},
        *(extra_cells or []),
    ]  # fmt: skip
    return DemandRequest.model_validate(
        {
            "schemaVersion": "1.0.0",
            "projectId": "prj-test",
            "networkRevisionId": "net-fixture-zona-rio-v1",
            "zoneSetRevisionId": "zones-test",
            "seed": seed,
            "timeProfile": {
                "timeWindow": {"startSeconds": 25200, "endSeconds": 28800},
                "sliceSeconds": 1800,
                "sliceShares": [0.5, 0.5],
            },
            "trafficInputs": inputs,
            "odMatrix": cells,
        }
    )


@pytest.fixture(scope="module")
def zone_index() -> ZoneIndex:
    zone_set = ZoneSet.model_validate(json.loads(ZONES_GEOJSON.read_text(encoding="utf-8")))
    taz = (ZONES_GEOJSON.parent / "zones.taz.xml").read_bytes()
    return ZoneIndex.from_artifacts(zone_set, taz)


def _build(req, index, network: FixtureNetwork, workdir: Path, runner=None):
    runner = runner or SubprocessToolRunner()
    effective = effective_zones(index, req.traffic_inputs)
    return build_artifacts(
        req,
        effective,
        network.net_path,
        runner=runner,
        workdir=workdir,
        deadline=time.monotonic() + 120,
        graph=network.graph,
    )


def test_real_build_on_the_fixture_network(zone_index, fixture_network, tmp_path) -> None:
    out = _build(_request(), zone_index, fixture_network, tmp_path)
    # 6 vph x 1 h = 6 passenger trips, 4 vph x 1 h = 4 truck trips
    assert out.report.requested_trips == 10
    assert out.report.routed_trips + out.report.unroutable_trips == 10
    assert out.report.by_vehicle_class["passenger"].requested_trips == 6
    assert out.report.by_vehicle_class["truck"].requested_trips == 4
    trips = parse_xml(out.trips)
    assert len(list(trips)) == 10
    assert all(t.attrib["fromTaz"].startswith("zone-") for t in trips)
    routes = parse_xml(out.routes)
    assert len(list(routes)) == out.report.routed_trips
    assert b"SYNTHETIC_DEMAND: generated, not observed" in out.routes
    assert b"discard" not in out.routes and str(tmp_path).encode() not in out.trips
    assert out.report.routed_trips > 0
    # Independent oracle: every routed vehicle's edges exist in the network and allow its class.
    net = sumolib.net.readNet(str(fixture_network.net_path), withInternal=False)
    for vehicle in routes:
        edges = vehicle.find("route").attrib["edges"].split()
        assert all(net.getEdge(e).allows(vehicle.attrib["type"]) for e in edges)


def test_same_request_gives_identical_bytes(zone_index, fixture_network, tmp_path) -> None:
    a = _build(_request(), zone_index, fixture_network, tmp_path / "a")
    b = _build(_request(), zone_index, fixture_network, tmp_path / "b")
    assert (a.vtypes, a.trips, a.routes) == (b.vtypes, b.trips, b.routes)


def test_seed_changes_the_trips(zone_index, fixture_network, tmp_path) -> None:
    a = _build(_request(seed=1), zone_index, fixture_network, tmp_path / "a")
    b = _build(_request(seed=2), zone_index, fixture_network, tmp_path / "b")
    assert a.trips != b.trips  # edge choice follows the seed (2.2)


def test_recording_runner_sees_one_od2trips_per_class_then_duarouter(
    zone_index, fixture_network, tmp_path
) -> None:
    runner = RecordingToolRunner(inner=SubprocessToolRunner())
    _build(_request(), zone_index, fixture_network, tmp_path, runner)
    assert [tool for tool, _ in runner.calls] == ["od2trips", "od2trips", "duarouter"]


def test_tool_failures_propagate(zone_index, fixture_network, tmp_path) -> None:
    with pytest.raises(BuilderError) as timeout:
        _build(_request(), zone_index, fixture_network, tmp_path / "a", BlockingToolRunner())
    assert timeout.value.code == "DEMAND_BUILD_TIMEOUT"
    with pytest.raises(BuilderError) as failed:
        _build(_request(), zone_index, fixture_network, tmp_path / "b", ExitingToolRunner())
    assert failed.value.code == "DEMAND_TOOL_FAILED"


def test_sumo_demand_cases_respect_the_bounds(fixture_network) -> None:
    from simtj_demand.allocation import cell_trip_total

    @given(sumo_demand_cases(fixture_network.internal_edges, fixture_network.boundary_edges))
    def check(case) -> None:
        req = case.request
        window = req.time_profile.time_window
        total = sum(cell_trip_total(c.vehicles_per_hour, window) for c in req.od_matrix)
        assert 1 <= total <= PBT_SUMO_MAX_TRIPS
        assert len(req.od_matrix) <= 12
        assert len({c.vehicle_class for c in req.od_matrix}) <= 3
        assert not {c.vehicle_class for c in req.od_matrix} & {"bus", "bicycle"}
        assert all(c.vehicles_per_hour > 0 for c in req.od_matrix)

    check()
