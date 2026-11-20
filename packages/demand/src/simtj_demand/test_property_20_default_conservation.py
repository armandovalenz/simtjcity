"""Property 20: class split conserves each pair volume, and scaling never raises a cell
(requirement 16.17). Pure function, no SUMO subprocess. Volumes are synthetic assumptions.

The pair volumes come from an independent oracle written from requirement 16.6 with exact
fractions, not from the code under test.
"""

from __future__ import annotations

import dataclasses
from collections import defaultdict
from fractions import Fraction
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import DefaultDemandInputs

from simtj_demand.allocation import cell_trip_total
from simtj_demand.conftest import FixtureNetwork
from simtj_demand.default_assumptions import (
    ASSUMPTIONS_1_0_0,
    ASSUMPTIONS_1_1_0,
    DefaultAssumptions,
)
from simtj_demand.default_request import build_default_request, gateway_capacity
from simtj_demand.errors import BuilderError
from simtj_demand.testing.default_strategies import INTERNAL_ZONE_ID, default_inputs

HUGE_BUDGET = 10**9  # unscaled: the budget is far above any generated total


def oracle_pair_volumes(
    net: Any, inputs: DefaultDemandInputs, assumptions: DefaultAssumptions
) -> dict[tuple[str, str], int]:
    """Requirement 16.6 (a) to (c), exact, rounded half up once per pair."""
    t, u = Fraction("0.3"), Fraction("0.15")
    source: dict[str, int] = defaultdict(int)
    sink: dict[str, int] = defaultdict(int)
    for gateway in inputs.gateway_edges:
        capacity = gateway_capacity(net, gateway.edge_id, assumptions)
        if capacity is None:
            continue
        if gateway.direction in ("IN", "BOTH"):
            source[gateway.zone_id] += capacity
        if gateway.direction in ("OUT", "BOTH"):
            sink[gateway.zone_id] += capacity
    zones = sorted(set(source) | set(sink))
    total_source, total_sink = sum(source.values()), sum(sink.values())
    pairs: dict[tuple[str, str], Fraction] = defaultdict(Fraction)
    for origin in zones:
        if source[origin] > 0:
            pairs[(origin, INTERNAL_ZONE_ID)] += source[origin] * (1 - t)
            others = [z for z in zones if z != origin and sink[z] > 0]
            for destination in others:
                share = Fraction(sink[destination], sum(sink[z] for z in others))
                pairs[(origin, destination)] += source[origin] * t * share
    for destination in zones:
        if sink[destination] > 0:
            pairs[(INTERNAL_ZONE_ID, destination)] += (
                total_source * (1 - t) * Fraction(sink[destination], total_sink)
            )
    pairs[(INTERNAL_ZONE_ID, INTERNAL_ZONE_ID)] += total_source * u
    return {k: int(v * 2 + 1) // 2 for k, v in pairs.items() if int(v * 2 + 1) // 2 > 0}


@pytest.mark.parametrize("base", [ASSUMPTIONS_1_0_0, ASSUMPTIONS_1_1_0], ids=["1.0.0", "1.1.0"])
def test_property_20_split_conserves_pair_volumes_and_scaling_never_raises_a_cell(
    fixture_network: FixtureNetwork, fixture_net: Any, base: DefaultAssumptions
) -> None:
    """Feature: synthetic-demand, Property 20: Conservation of pair volumes and scaling bound.

    Validates: Requirements 16.6, 16.7, 16.17
    """
    edge_ids = sorted(e.getID() for e in fixture_net.getEdges(withInternal=False))

    @given(default_inputs(edge_ids), st.integers(min_value=50, max_value=10_000))
    def check(inputs: DefaultDemandInputs, budget: int) -> None:
        unscaled_assumptions = dataclasses.replace(base, trip_budget=HUGE_BUDGET)
        try:
            unscaled = build_default_request(
                fixture_net, inputs, unscaled_assumptions, project_id="prj-test"
            )
        except BuilderError:
            return
        before: dict[tuple[str, str, str], int] = {
            (c.origin_zone_id, c.destination_zone_id, c.vehicle_class): c.vehicles_per_hour
            for c in unscaled.request.od_matrix
        }
        assert unscaled.profile["budgetScale"] == 1.0
        # The classes of the split in use sum to the pair volume of 16.6, for every pair.
        by_pair: dict[tuple[str, str], int] = defaultdict(int)
        for (origin, destination, _vehicle_class), volume in before.items():
            by_pair[(origin, destination)] += volume
        assert dict(by_pair) == oracle_pair_volumes(fixture_net, inputs, base)

        # The same inputs under a smaller budget: scaling floors, never raises a cell, fits budget.
        small = dataclasses.replace(base, trip_budget=budget)
        scaled = build_default_request(fixture_net, inputs, small, project_id="prj-test")
        after = {
            (c.origin_zone_id, c.destination_zone_id, c.vehicle_class): c.vehicles_per_hour
            for c in scaled.request.od_matrix
        }
        window = scaled.request.time_profile.time_window  # type: ignore[union-attr]
        total = sum(cell_trip_total(v, window) for v in before.values())
        if total <= budget:
            assert after == before
            assert scaled.profile["budgetScale"] == 1.0
        else:
            assert after == {
                k: v * budget // total for k, v in before.items() if v * budget // total
            }
            assert scaled.profile["budgetScale"] == float(Fraction(budget, total))
        assert all(after[k] <= before[k] for k in after)
        assert sum(cell_trip_total(v, window) for v in after.values()) <= budget

    check()
