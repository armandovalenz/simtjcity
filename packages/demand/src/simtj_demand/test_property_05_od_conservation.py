"""Property 5 with the real od2trips. Counts are checked with independent Fraction arithmetic."""

from collections import Counter
from fractions import Fraction

import pytest
from hypothesis import given

from simtj_demand.allocation import cell_trip_total, slice_allocation, slice_bounds
from simtj_demand.canonical_xml import parse_xml
from simtj_demand.conftest import FixtureNetwork
from simtj_demand.testing.strategies import sumo_demand_cases
from simtj_demand.testing.sumo_build import build_case

pytestmark = pytest.mark.sumo


def test_property_5_trips_per_cell_and_slice_equal_the_slice_allocation(
    fixture_network: FixtureNetwork,
) -> None:
    """Feature: synthetic-demand, Property 5: Trips per OD_Cell and Time_Slice equal the
    Slice_Allocation.

    Validates: Requirements 12.5, 15.1, 15.2
    """

    @given(sumo_demand_cases(fixture_network.internal_edges, fixture_network.boundary_edges))
    def check(case) -> None:
        req = case.request
        profile = req.time_profile
        window = profile.time_window
        bounds = slice_bounds(profile)
        outputs = build_case(case, fixture_network)

        counts: Counter[tuple[str, str, str, int]] = Counter()
        for trip in parse_xml(outputs.trips):
            if trip.tag != "trip":
                continue
            depart = Fraction(trip.attrib["depart"])
            slots = [k for k, (lo, hi) in enumerate(bounds) if lo <= depart < hi]
            assert len(slots) == 1, f"depart {depart} is in no Time_Slice"
            counts[
                (trip.attrib["fromTaz"], trip.attrib["toTaz"], trip.attrib["type"], slots[0])
            ] += 1

        keys = {(c.origin_zone_id, c.destination_zone_id, c.vehicle_class) for c in req.od_matrix}
        assert {k[:3] for k in counts} <= keys  # no trip outside the OD_Matrix

        shares = [Fraction(s) for s in profile.slice_shares]
        denominator = sum(shares, Fraction(0))
        for cell in req.od_matrix:
            total = cell_trip_total(cell.vehicles_per_hour, window)
            expected = slice_allocation(total, profile.slice_shares)
            observed = [
                counts[(cell.origin_zone_id, cell.destination_zone_id, cell.vehicle_class, k)]
                for k in range(len(bounds))
            ]
            assert observed == list(expected)
            assert sum(observed) == total
            for k, n in enumerate(observed):
                assert abs(n - total * shares[k] / denominator) < 1

    check()
