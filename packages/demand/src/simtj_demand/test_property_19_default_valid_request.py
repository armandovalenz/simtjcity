"""Property 19: a default request is valid and within the trip budget (requirement 16.16).

Pure function, no SUMO subprocess. Volumes are synthetic assumptions.
"""

from __future__ import annotations

import dataclasses
from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import DefaultDemandInputs

from simtj_demand.allocation import cell_trip_total
from simtj_demand.conftest import FixtureNetwork
from simtj_demand.default_assumptions import DEFAULT_ASSUMPTIONS
from simtj_demand.default_request import build_default_request, gateway_capacity
from simtj_demand.errors import BuilderError
from simtj_demand.semantics import DemandLimits, validate_semantics
from simtj_demand.testing.default_strategies import INTERNAL_ZONE_ID, default_inputs
from simtj_demand.zones import ZoneIndex, ZoneRecord

LIMITS = DemandLimits(
    max_demand_trips=20_000,
    max_demand_window_seconds=7_200,
    max_demand_build_seconds=600,
    max_unroutable_fraction=0.02,
)


def _index(inputs: DefaultDemandInputs) -> ZoneIndex:
    zones: dict[str, ZoneRecord] = {
        INTERNAL_ZONE_ID: ZoneRecord(
            zone_id=INTERNAL_ZONE_ID,
            kind="INTERNAL",
            gateway_edge_ids=frozenset(),
            source_edge_ids=frozenset({"internal-a"}),
            sink_edge_ids=frozenset({"internal-b"}),
        )
    }
    for zone_id in sorted({g.zone_id for g in inputs.gateway_edges}):
        zones[zone_id] = ZoneRecord(
            zone_id=zone_id,
            kind="SURROUNDING",
            gateway_edge_ids=frozenset(
                g.edge_id for g in inputs.gateway_edges if g.zone_id == zone_id
            ),
            source_edge_ids=frozenset(),
            sink_edge_ids=frozenset(),
        )
    return ZoneIndex(zones=zones)


def _usable(net: Any, inputs: DefaultDemandInputs) -> tuple[bool, bool]:
    """Oracle for 16.12: is there a usable SOURCE-capable and a usable SINK-capable gateway?"""
    source = sink = False
    for gateway in inputs.gateway_edges:
        if gateway_capacity(net, gateway.edge_id, DEFAULT_ASSUMPTIONS) is None:
            continue
        source |= gateway.direction in ("IN", "BOTH")
        sink |= gateway.direction in ("OUT", "BOTH")
    return source, sink


def test_property_19_default_request_is_valid_within_budget(
    fixture_network: FixtureNetwork, fixture_net: Any
) -> None:
    """Feature: synthetic-demand, Property 19: A default request is valid and within budget.

    Validates: Requirements 16.12, 16.16
    """
    edge_ids = sorted(e.getID() for e in fixture_net.getEdges(withInternal=False))

    @given(default_inputs(edge_ids), st.sampled_from((100, 1_000, 10_000)))
    def check(inputs: DefaultDemandInputs, budget: int) -> None:
        assumptions = dataclasses.replace(DEFAULT_ASSUMPTIONS, trip_budget=budget)
        has_source, has_sink = _usable(fixture_net, inputs)
        try:
            build = build_default_request(fixture_net, inputs, assumptions, project_id="prj-test")
        except BuilderError as err:
            assert err.code == "DEFAULT_DEMAND_NO_GATEWAYS"
            assert not (has_source and has_sink)
            return
        assert has_source and has_sink
        request = build.request
        # The request passes layer 2 with no issue (16.16).
        assert validate_semantics(request, _index(inputs), LIMITS, bicycle_enabled=False) == []
        # Every Traffic_Input names an edge of its Surrounding_Zone.
        supplied = {(g.zone_id, g.edge_id) for g in inputs.gateway_edges}
        assert all((t.zone_id, t.edge_id) in supplied for t in request.traffic_inputs)
        # Integer volumes of at least 1, and the sum within the trip budget.
        window = request.time_profile.time_window  # type: ignore[union-attr]
        assert all(c.vehicles_per_hour >= 1 for c in request.od_matrix)
        assert (
            sum(cell_trip_total(c.vehicles_per_hour, window) for c in request.od_matrix) <= budget
        )
        # The Default_Profile accounts for every supplied edge (16.4, 16.11).
        profile = build.profile
        assert profile["gatewayEdgeCount"] == len(inputs.gateway_edges)
        assert (
            len(profile["gatewayCapacities"]) + profile["excludedGatewayEdges"]
            == profile["gatewayEdgeCount"]
        )
        assert 0 < profile["budgetScale"] <= 1

    check()
