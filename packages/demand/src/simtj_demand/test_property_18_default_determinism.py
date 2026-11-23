"""Property 18: a default demand is deterministic (requirement 16.15).

The pure function runs at the default budget of 100 examples; the full build runs the real
od2trips and duarouter (``sumo`` marker) with a small trip budget so each example stays fast.
Volumes are synthetic assumptions.
"""

from __future__ import annotations

import dataclasses
import hashlib
import tempfile
import time
from pathlib import Path
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import DefaultDemandInputs

from simtj_demand.conftest import FixtureNetwork
from simtj_demand.default_assumptions import ASSUMPTIONS_1_0_0, ASSUMPTIONS_1_1_0, VERSION_1_1_0
from simtj_demand.default_request import build_default_request, default_request_bytes
from simtj_demand.errors import BuilderError
from simtj_demand.pipeline import build_artifacts
from simtj_demand.sumo_tools import SubprocessToolRunner
from simtj_demand.testing.default_strategies import INTERNAL_ZONE_ID, default_inputs
from simtj_demand.zones import ZoneIndex, ZoneRecord, effective_zones

PROJECT = "prj-test"


def _outcome(net: Any, inputs: DefaultDemandInputs, assumptions: Any = ASSUMPTIONS_1_0_0) -> Any:
    try:
        build = build_default_request(net, inputs, assumptions, project_id=PROJECT)
    except BuilderError as err:
        return ("error", err.code)
    return ("ok", default_request_bytes(build), build.profile)


def test_property_18_pure_function_returns_byte_identical_requests(
    fixture_network: FixtureNetwork, fixture_net: Any
) -> None:
    """Feature: synthetic-demand, Property 18: A default request is byte-identical on repeat.

    Validates: Requirements 16.9, 16.15
    """
    edge_ids = sorted(e.getID() for e in fixture_net.getEdges(withInternal=False))

    @given(default_inputs(edge_ids), st.randoms(use_true_random=False))
    def check(inputs: DefaultDemandInputs, rnd: Any) -> None:
        first = _outcome(fixture_net, inputs)
        second = _outcome(fixture_net, inputs)
        assert first == second
        # The order of the supplied gateway list does not matter (16.9).
        shuffled = list(inputs.gateway_edges)
        rnd.shuffle(shuffled)
        reordered = inputs.model_copy(update={"gateway_edges": shuffled})
        assert _outcome(fixture_net, reordered) == first

    check()


def test_property_14_default_1_1_0_request_is_deterministic_with_three_classes(
    fixture_network: FixtureNetwork, fixture_net: Any
) -> None:
    """Feature: 3d-sumo-scene, Property 14: The default request is deterministic under
    ``default-demand-1.1.0``, with only passenger, motorcycle and truck OD_Cells.
    Validates: Requirements 14.5, 14.11
    """
    edge_ids = sorted(e.getID() for e in fixture_net.getEdges(withInternal=False))

    @given(default_inputs(edge_ids, VERSION_1_1_0), st.randoms(use_true_random=False))
    def check(inputs: DefaultDemandInputs, rnd: Any) -> None:
        first = _outcome(fixture_net, inputs, ASSUMPTIONS_1_1_0)
        assert _outcome(fixture_net, inputs, ASSUMPTIONS_1_1_0) == first
        # The table row named by the inputs is the one read when none is passed.
        assert _outcome(fixture_net, inputs, None) == first
        shuffled = list(inputs.gateway_edges)
        rnd.shuffle(shuffled)
        reordered = inputs.model_copy(update={"gateway_edges": shuffled})
        assert _outcome(fixture_net, reordered, ASSUMPTIONS_1_1_0) == first
        if first[0] == "ok":
            build = build_default_request(fixture_net, inputs, project_id=PROJECT)
            classes = {cell.vehicle_class for cell in build.request.od_matrix}
            assert classes <= {"passenger", "motorcycle", "truck"}

    check()


def _case_index(inputs: DefaultDemandInputs, internal_edges: list[str]) -> ZoneIndex:
    """A ``ZoneIndex`` for the inputs: the Internal_Zone over fixture edges, gateways per zone."""
    zones: dict[str, ZoneRecord] = {
        INTERNAL_ZONE_ID: ZoneRecord(
            zone_id=INTERNAL_ZONE_ID,
            kind="INTERNAL",
            gateway_edge_ids=frozenset(),
            source_edge_ids=frozenset(internal_edges),
            sink_edge_ids=frozenset(internal_edges),
        )
    }
    for zone_id in sorted({g.zone_id for g in inputs.gateway_edges}):
        edges = frozenset(g.edge_id for g in inputs.gateway_edges if g.zone_id == zone_id)
        zones[zone_id] = ZoneRecord(
            zone_id=zone_id,
            kind="SURROUNDING",
            gateway_edge_ids=edges,
            source_edge_ids=frozenset(),
            sink_edge_ids=frozenset(),
        )
    return ZoneIndex(zones=zones)


@pytest.mark.sumo
def test_property_18_full_default_build_is_byte_identical(
    fixture_network: FixtureNetwork, fixture_net: Any
) -> None:
    """Feature: synthetic-demand, Property 18: A full default build is byte-identical on repeat.

    The trip budget is 40 (a test value; the table holds 10,000) so od2trips and duarouter stay
    fast; budget scaling is exercised by it. Validates: Requirements 16.15
    """
    small = dataclasses.replace(ASSUMPTIONS_1_0_0, trip_budget=40)
    pool = sorted(set(fixture_network.boundary_edges))
    internal = list(fixture_network.internal_edges[:6])

    def build_once(inputs: DefaultDemandInputs) -> dict[str, bytes] | None:
        try:
            built = build_default_request(fixture_net, inputs, small, project_id=PROJECT)
        except BuilderError:
            return None
        index = _case_index(inputs, internal)
        with tempfile.TemporaryDirectory(prefix="simtj-default-") as tmp:
            outputs = build_artifacts(
                built.request,
                effective_zones(index, built.request.traffic_inputs),
                fixture_network.net_path,
                runner=SubprocessToolRunner(),
                workdir=Path(tmp) / "work",
                deadline=time.monotonic() + 120,
                graph=fixture_network.graph,
            )
        return {
            "od-inputs": outputs.od_inputs,
            "vtypes": outputs.vtypes,
            "trips": outputs.trips,
            "routes": outputs.routes,
        }

    @given(default_inputs(pool))
    def check(inputs: DefaultDemandInputs) -> None:
        first, second = build_once(inputs), build_once(inputs)
        assert first == second
        if first is not None:
            for name, body in first.items():
                assert hashlib.sha256(body).hexdigest() == hashlib.sha256(second[name]).hexdigest()  # type: ignore[index]

    check()
