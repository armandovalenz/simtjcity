"""Property 1 with the real od2trips and duarouter. Volumes are synthetic assumptions."""

import hashlib

import pytest
from hypothesis import given

from simtj_demand.conftest import FixtureNetwork
from simtj_demand.testing.strategies import sumo_demand_cases
from simtj_demand.testing.sumo_build import build_case

pytestmark = pytest.mark.sumo


def test_property_1_same_request_gives_byte_identical_artifacts(
    fixture_network: FixtureNetwork,
) -> None:
    """Feature: synthetic-demand, Property 1: Same request, byte-identical artifacts.

    Validates: Requirements 2.1, 2.7
    """

    @given(sumo_demand_cases(fixture_network.internal_edges, fixture_network.boundary_edges))
    def check(case) -> None:
        first = build_case(case, fixture_network)
        second = build_case(case, fixture_network)
        assert first.vtypes == second.vtypes
        assert first.trips == second.trips
        assert first.routes == second.routes
        for name in ("vtypes", "trips", "routes"):
            digest_a = hashlib.sha256(getattr(first, name)).hexdigest()
            digest_b = hashlib.sha256(getattr(second, name)).hexdigest()
            assert digest_a == digest_b

    check()
