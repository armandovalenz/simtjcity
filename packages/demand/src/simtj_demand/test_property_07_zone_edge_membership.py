"""Property 7 with the real od2trips. The oracle recomputes the edge sets itself."""

import pytest
from hypothesis import given

from simtj_demand.canonical_xml import parse_xml
from simtj_demand.conftest import FixtureNetwork
from simtj_demand.testing.strategies import sumo_demand_cases
from simtj_demand.testing.sumo_build import build_case
from simtj_demand.zones import effective_zones

pytestmark = pytest.mark.sumo


def test_property_7_every_trip_starts_and_ends_on_its_zones_edges(
    fixture_network: FixtureNetwork,
) -> None:
    """Feature: synthetic-demand, Property 7: Every trip starts and ends on its Zones' edges.

    Validates: Requirements 13.1, 13.2, 13.3, 13.4, 15.4
    """

    @given(sumo_demand_cases(fixture_network.internal_edges, fixture_network.boundary_edges))
    def check(case) -> None:
        # Oracle: from the generated Zone_Set and Traffic_Inputs, not from districts.taz.xml
        # and not from case.effective.
        expected = effective_zones(case.index, case.request.traffic_inputs)
        outputs = build_case(case, fixture_network)
        trips = [t for t in parse_xml(outputs.trips) if t.tag == "trip"]
        assert trips
        for trip in trips:
            origin, destination = trip.attrib["fromTaz"], trip.attrib["toTaz"]
            assert origin in expected and destination in expected
            assert trip.attrib["from"] in expected[origin].sources
            assert trip.attrib["to"] in expected[destination].sinks

    check()
