"""Property 4 with the real duarouter. The oracle is sumolib ``Edge.allows``, not ``NetGraph``."""

import pytest
import sumolib
from hypothesis import assume, given

from simtj_demand.canonical_xml import parse_xml
from simtj_demand.conftest import FixtureNetwork
from simtj_demand.testing.strategies import sumo_demand_cases
from simtj_demand.testing.sumo_build import build_case

pytestmark = pytest.mark.sumo

_HEAVY = ("truck", "trailer")


def test_property_4_trucks_and_trailers_use_only_edges_that_allow_their_class(
    fixture_network: FixtureNetwork,
) -> None:
    """Feature: synthetic-demand, Property 4: Routed trucks and trailers use only edges that
    allow their class.

    Validates: Requirements 14.1, 14.5
    """
    net = sumolib.net.readNet(str(fixture_network.net_path), withInternal=False)
    inspected = 0

    @given(sumo_demand_cases(fixture_network.internal_edges, fixture_network.boundary_edges))
    def check(case) -> None:
        nonlocal inspected
        assume(any(c.vehicle_class in _HEAVY for c in case.request.od_matrix))
        outputs = build_case(case, fixture_network)
        for vehicle in parse_xml(outputs.routes):
            if vehicle.tag != "vehicle" or vehicle.attrib["type"] not in _HEAVY:
                continue
            inspected += 1
            edges = vehicle.find("route").attrib["edges"].split()
            assert edges
            for edge_id in edges:
                assert net.getEdge(edge_id).allows(vehicle.attrib["type"]), (
                    vehicle.attrib["id"],
                    edge_id,
                )

    check()
    assert inspected > 0, "no routed truck or trailer was inspected; the property was vacuous"
