"""Transit: base routes, effective set, stops, bus paths, files and the id map (tasks 14.1 to
14.7; Properties 21, 22, 35, 36)."""

from __future__ import annotations

import itertools
import subprocess
from collections import deque
from pathlib import Path
from typing import Any

import pytest
from hypothesis import assume, given
from hypothesis import strategies as st
from simtj_contracts import CandidateIdMap
from simtj_geoprep.roads_model import BaseTransitRoute, StopFeature

from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.patch.direction import IdChange
from simtj_runner.patch.id_map import (
    build_candidate_id_map,
    candidate_id_map_bytes,
    merge_changes,
    transit_and_signal_changes,
)
from simtj_runner.patch.plain import parse_xml_elements, write_plain
from simtj_runner.patch.transit import (
    BusGraph,
    BusStop,
    EffectiveRoute,
    effective_routes,
    parse_base_routes,
    place_stops,
    shortest_bus_path,
    stop_ids_of,
    transit_files,
)
from simtj_runner.projection import SumoProjection
from simtj_runner.testing.plain_builders import (
    LOCATION,
    direction_op,
    edge,
    network,
    node,
    operations,
    remove_route_op,
    signal_op,
    upsert_route_op,
)

# --- 14.1 / Property 36: base routes ------------------------------------------------------


def _route_json(number: int, stops: list[str], headway: int = 10) -> dict[str, Any]:
    return {"routeId": f"osm-route-{number}", "stopIds": stops, "headwayMinutes": headway}


def test_an_absent_member_gives_no_routes() -> None:
    assert parse_base_routes({"type": "FeatureCollection"}) == []


def test_valid_routes_come_back_in_order() -> None:
    raw = [_route_json(7, ["a", "b"]), _route_json(3, ["b", "c", "d"], 15)]
    routes = parse_base_routes({"transitRoutes": raw})
    assert [r.route_id for r in routes] == ["osm-route-7", "osm-route-3"]
    assert routes[1].headway_minutes == 15 and routes[1].stop_ids == ["b", "c", "d"]


def test_a_member_that_is_not_a_list_has_no_index() -> None:
    with pytest.raises(RunnerFailure) as raised:
        parse_base_routes({"transitRoutes": {"routeId": "osm-route-1"}})
    failure = raised.value
    assert failure.detail_code == "BASE_ROUTE_INVALID" and failure.entry_index is None
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED and failure.code == "VALIDATION_ERROR"
    assert failure.message == "The base transit routes are not a list."


@pytest.mark.parametrize("missing", ["routeId", "stopIds", "headwayMinutes"])
def test_a_missing_member_names_the_entry(missing: str) -> None:
    entry = _route_json(5, ["a", "b"])
    del entry[missing]
    with pytest.raises(RunnerFailure) as raised:
        parse_base_routes({"transitRoutes": [_route_json(1, ["a", "b"]), entry]})
    failure = raised.value
    assert failure.detail_code == "BASE_ROUTE_INVALID" and failure.entry_index == 1
    assert failure.route_id == (None if missing == "routeId" else "osm-route-5")


def test_a_non_object_entry_and_an_invalid_route_id_have_no_route_id() -> None:
    with pytest.raises(RunnerFailure) as raised:
        parse_base_routes({"transitRoutes": ["nope"]})
    assert raised.value.route_id is None and raised.value.entry_index == 0
    entry = _route_json(1, ["a", "b"])
    entry["routeId"] = "has/slash"  # not a SumoId: never echoed
    with pytest.raises(RunnerFailure) as raised:
        parse_base_routes({"transitRoutes": [entry]})
    assert raised.value.route_id is None and "slash" not in raised.value.message


def test_a_repeated_route_id_names_the_second_entry() -> None:
    raw = [_route_json(1, ["a", "b"]), _route_json(2, ["a", "b"]), _route_json(1, ["c", "d"])]
    with pytest.raises(RunnerFailure) as raised:
        parse_base_routes({"transitRoutes": raw})
    failure = raised.value
    assert failure.detail_code == "BASE_ROUTE_DUPLICATE"
    assert failure.route_id == "osm-route-1" and failure.entry_index == 2
    assert failure.message == "Base transit route osm-route-1 appears twice (entry 2)."


_stop_names = st.lists(
    st.integers(0, 40).map(lambda n: f"stop-{n}"), min_size=2, max_size=6, unique=True
)


@st.composite
def _valid_route_lists(draw: st.DrawFn) -> list[dict[str, Any]]:
    numbers = draw(st.lists(st.integers(1, 10**6), max_size=8, unique=True))
    return [_route_json(n, draw(_stop_names), draw(st.integers(1, 120))) for n in numbers]


@given(
    routes=_valid_route_lists(),
    defect=st.sampled_from(["routeId", "stopIds", "headwayMinutes", "duplicate", None]),
    position=st.integers(0, 100),
)
def test_property_36_base_route_parsing_accepts_valid_lists_and_names_the_first_defect(
    routes: list[dict[str, Any]], defect: str | None, position: int
) -> None:
    """Feature: simulation-lifecycle, Property 36: Base route parsing accepts valid lists and
    names the first defect

    Validates: Requirements 3.23, 3.24
    """
    if defect is None or not routes:
        parsed = parse_base_routes({"transitRoutes": routes})
        assert parsed == [BaseTransitRoute.model_validate(r) for r in routes]
        assert parse_base_routes({}) == []
        return
    index = position % len(routes)
    injected = [dict(r) for r in routes]
    if defect == "duplicate":
        assume(len(injected) >= 2)
        index = 1 + position % (len(injected) - 1)
        injected[index]["routeId"] = injected[position % index]["routeId"]
        expected_id = injected[index]["routeId"]
        expected = "BASE_ROUTE_DUPLICATE"
    else:
        expected_id = injected[index]["routeId"]
        del injected[index][defect]
        expected = "BASE_ROUTE_INVALID"
        if defect == "routeId":
            expected_id = None
    with pytest.raises(RunnerFailure) as raised:
        parse_base_routes({"transitRoutes": injected})
    failure = raised.value
    assert failure.detail_code == expected
    assert failure.entry_index == index
    assert failure.route_id == expected_id
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED


# --- 14.2 / Property 35: the Effective_Transit_Route_Set ------------------------------------


@st.composite
def _route_scenarios(draw: st.DrawFn) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    base_numbers = draw(st.lists(st.integers(1, 30), max_size=20, unique=True))
    base = [_route_json(n, draw(_stop_names), draw(st.integers(1, 120))) for n in base_numbers]
    base_ids = [r["routeId"] for r in base]
    new_ids = [f"new-{n}" for n in draw(st.lists(st.integers(1, 30), max_size=8, unique=True))]
    targets = draw(
        st.lists(st.sampled_from([*base_ids, *new_ids, "new-extra"]), unique=True, max_size=20)
    )
    ops: list[dict[str, Any]] = []
    for index, route_id in enumerate(targets):
        if draw(st.booleans()):
            ops.append(
                upsert_route_op(
                    f"op-{index}", route_id, draw(_stop_names), draw(st.integers(1, 120))
                )
            )
        else:
            ops.append(remove_route_op(f"op-{index}", route_id))
    return base, ops


@given(scenario=_route_scenarios())
def test_property_35_the_effective_transit_route_set_matches_a_reference_model(
    scenario: tuple[list[dict[str, Any]], list[dict[str, Any]]],
) -> None:
    """Feature: simulation-lifecycle, Property 35: The Effective_Transit_Route_Set matches a
    reference model

    Validates: Requirements 3.22, 3.25
    """
    base_json, ops_json = scenario
    base = [BaseTransitRoute.model_validate(r) for r in base_json]
    result = effective_routes(base, operations(ops_json))

    model: dict[str, tuple[tuple[str, ...], int, str | None]] = {
        r["routeId"]: (tuple(r["stopIds"]), r["headwayMinutes"], None) for r in base_json
    }
    for op in ops_json:
        if op["type"] == "UPSERT_TRANSIT_ROUTE":
            model[op["routeId"]] = (tuple(op["stopIds"]), op["headwayMinutes"], op["opId"])
    for op in ops_json:
        if op["type"] == "REMOVE_TRANSIT_ROUTE":
            model.pop(op["routeId"], None)
    expected = [EffectiveRoute(rid, *model[rid]) for rid in sorted(model)]

    assert result == expected
    ids = [r.route_id for r in result]
    assert len(ids) == len(set(ids)) and ids == sorted(ids)
    removed = {op["routeId"] for op in ops_json if op["type"] == "REMOVE_TRANSIT_ROUTE"}
    assert not removed & set(ids)
    set_by = {op["routeId"]: op["opId"] for op in ops_json if op["type"] == "UPSERT_TRANSIT_ROUTE"}
    for route in result:
        assert route.op_id == set_by.get(route.route_id)  # unchanged base routes have none


# --- 14.4 / Property 22: bus paths ----------------------------------------------------------


@st.composite
def _graph_cases(draw: st.DrawFn) -> tuple[BusGraph, list[tuple[int, int]]]:
    count = draw(st.integers(2, 7))
    names = [f"e{i}" for i in range(count)]
    lengths = {n: draw(st.sampled_from([1, 2, 10, 20])) for n in names}
    density = draw(st.sampled_from([0.4, 0.7, 0.9]))
    successors: dict[str, tuple[str, ...]] = {}
    for name in names:
        chosen = [o for o in names if o != name and draw(st.floats(0, 1)) < density]
        successors[name] = tuple(chosen)
    # most stops sit on edges of the graph; an edge outside it (index 8) must give no path
    stop_edges = st.one_of(st.integers(0, count - 1), st.integers(0, count - 1), st.just(8))
    stops = draw(st.lists(st.tuples(stop_edges, st.integers(0, 50)), min_size=2, max_size=4))
    return BusGraph(lengths, successors), stops


def _reference_paths(
    graph: BusGraph, source: str, target: str, source_pos: float, target_pos: float
) -> list[tuple[str, ...]]:
    """Every simple path (the start may be revisited once as the end), by depth-first search."""
    found: list[tuple[str, ...]] = []

    def walk(path: tuple[str, ...]) -> None:
        node = path[-1]
        if node == target and (len(path) > 1 or target_pos >= source_pos):
            found.append(path)
            if len(path) > 1:
                return
        for nxt in graph.successors.get(node, ()):
            if nxt not in path or nxt == source == target:  # the start edge may end the path
                walk((*path, nxt))

    walk((source,))
    return found


def _bfs_reachable(
    graph: BusGraph, source: str, target: str, source_pos: float, target_pos: float
) -> bool:
    if source == target and target_pos >= source_pos:
        return True
    queue = deque(graph.successors.get(source, ()))
    seen = set(queue)
    while queue:
        node = queue.popleft()
        if node == target:
            return True
        for nxt in graph.successors.get(node, ()):
            if nxt not in seen:
                seen.add(nxt)
                queue.append(nxt)
    return False


@given(case=_graph_cases())
def test_property_22_bus_paths_match_a_reference_search(
    case: tuple[BusGraph, list[tuple[int, int]]],
) -> None:
    """Feature: simulation-lifecycle, Property 22: Bus paths match a reference search

    Validates: Requirements 3.9
    """
    graph, stops = case
    for (first_edge, first_pos), (second_edge, second_pos) in itertools.pairwise(stops):
        source, target = f"e{first_edge}", f"e{second_edge}"
        path = shortest_bus_path(graph, source, target, first_pos, second_pos)
        in_graph = source in graph.lengths and target in graph.lengths
        reachable = in_graph and _bfs_reachable(graph, source, target, first_pos, second_pos)
        assert (path is not None) == reachable
        if path is None:
            continue
        assert path[0] == source and path[-1] == target
        assert all(edge_id in graph.lengths for edge_id in path)
        assert all(b in graph.successors.get(a, ()) for a, b in itertools.pairwise(path))
        cost = sum(graph.lengths[e] for e in path)
        reference = _reference_paths(graph, source, target, first_pos, second_pos)
        assert reference
        assert cost == min(sum(graph.lengths[e] for e in candidate) for candidate in reference)
        assert path == shortest_bus_path(graph, source, target, first_pos, second_pos)


# --- 14.4 examples -----------------------------------------------------------------------


def _line_graph() -> BusGraph:
    return BusGraph({"a": 10, "b": 10, "c": 10}, {"a": ("b",), "b": ("c",)})


def _stops() -> dict[str, BusStop]:
    return {
        "s1": BusStop("s1", "a", "a_0", 1.0, 5.0),
        "s2": BusStop("s2", "c", "c_0", 2.0, 6.0),
        "s3": BusStop("s3", "a", "a_0", 8.0, 9.0),
    }


def test_same_edge_stops_need_a_forward_position_else_a_loop() -> None:
    graph = BusGraph({"a": 5, "b": 5}, {"a": ("b",), "b": ("a",)})
    assert shortest_bus_path(graph, "a", "a", 1.0, 3.0) == ("a",)
    assert shortest_bus_path(graph, "a", "a", 3.0, 1.0) == ("a", "b", "a")
    assert shortest_bus_path(_line_graph(), "a", "a", 3.0, 1.0) is None


def test_ties_are_broken_by_edge_id() -> None:
    graph = BusGraph({"s": 1, "x": 5, "y": 5, "t": 1}, {"s": ("x", "y"), "x": ("t",), "y": ("t",)})
    assert shortest_bus_path(graph, "s", "t", 0, 0) == ("s", "x", "t")


def test_an_empty_route_set_writes_no_files() -> None:
    assert transit_files([], {}, BusGraph({}, {}), 3600).add_xml is None


def test_transit_files_for_one_route() -> None:
    routes = [EffectiveRoute("bus-1", ("s1", "s2"), 15, "op-4")]
    files = transit_files(routes, _stops(), _line_graph(), 3600)
    assert files.add_xml is not None and files.rou_xml is not None
    add = parse_xml_elements(files.add_xml)
    assert [e.tag for e in add] == ["vType", "busStop", "busStop"]
    assert add[0].get("id") == "simtj_bus" and add[0].get("vClass") == "bus"
    assert add[0].get("length") == "12.00"
    assert add[1].attrs == (("id", "s1"), ("lane", "a_0"), ("startPos", "1.00"), ("endPos", "5.00"))
    rou = parse_xml_elements(files.rou_xml)
    assert [e.tag for e in rou] == ["route", "flow"]
    assert rou[0].get("edges") == "a b c"
    assert [(s.get("busStop"), s.get("duration")) for s in rou[0].children] == [
        ("s1", "20"),
        ("s2", "20"),
    ]
    assert rou[1].attrs == (
        ("id", "transit_bus-1"), ("type", "simtj_bus"), ("route", "transit_bus-1"),
        ("begin", "0"), ("end", "3600"), ("period", "900"), ("departLane", "best"),
        ("departSpeed", "max"),
    )  # fmt: skip


def test_an_unroutable_pair_names_the_route_and_the_operation() -> None:
    graph = BusGraph({"a": 10, "c": 10}, {})
    with pytest.raises(RunnerFailure) as raised:
        transit_files([EffectiveRoute("bus-1", ("s1", "s2"), 15, "op-4")], _stops(), graph, 3600)
    failure = raised.value
    assert failure.detail_code == "TRANSIT_UNROUTABLE" and failure.op_id == "op-4"
    assert failure.message == (
        "Transit route bus-1 (operation op-4) has no bus path between stops s1 and s2."
    )
    assert failure.ids == ("s1", "s2")


def test_an_unroutable_base_route_has_no_operation_in_its_message() -> None:
    graph = BusGraph({"a": 10, "c": 10}, {})
    with pytest.raises(RunnerFailure) as raised:
        transit_files([EffectiveRoute("osm-route-9", ("s1", "s2"), 15, None)], _stops(), graph, 60)
    assert raised.value.op_id is None and "operation" not in raised.value.message
    assert raised.value.route_id == "osm-route-9"


# --- Property 21 ---------------------------------------------------------------------------


@given(scenario=_route_scenarios(), duration=st.integers(60, 7200))
def test_property_21_transit_files_follow_the_effective_routes(
    scenario: tuple[list[dict[str, Any]], list[dict[str, Any]]], duration: int
) -> None:
    """Feature: simulation-lifecycle, Property 21: Transit files follow the effective routes

    Validates: Requirements 3.3, 3.4, 3.17, 3.22
    """
    base_json, ops_json = scenario
    base = [BaseTransitRoute.model_validate(r) for r in base_json]
    ops = operations(ops_json)
    routes = effective_routes(base, ops)
    names = sorted(stop_ids_of(routes))
    stops = {
        name: BusStop(name, f"e{i % 5}", f"e{i % 5}_0", float(i), float(i) + 5.0)
        for i, name in enumerate(names)
    }
    edges = [f"e{i}" for i in range(5)]
    graph = BusGraph({e: 10 for e in edges}, {e: tuple(x for x in edges if x != e) for e in edges})
    files = transit_files(routes, stops, graph, duration)
    if not routes:
        assert files.add_xml is None and files.rou_xml is None
        return
    assert files.add_xml is not None and files.rou_xml is not None
    rou = parse_xml_elements(files.rou_xml)
    route_elems = [e for e in rou if e.tag == "route"]
    flow_elems = [e for e in rou if e.tag == "flow"]
    assert len(route_elems) == len(flow_elems) == len(routes)
    by_id = {e.get("id"): e for e in route_elems}
    for route, flow in zip(routes, flow_elems, strict=True):
        element = by_id[f"transit_{route.route_id}"]
        assert [s.get("busStop") for s in element.children] == list(route.stop_ids)
        assert flow.get("route") == element.get("id") and flow.get("type") == "simtj_bus"
        assert (flow.get("begin"), flow.get("end")) == ("0", str(duration))
        assert flow.get("period") == str(route.headway_minutes * 60)
    removed = {o["routeId"] for o in ops_json if o["type"] == "REMOVE_TRANSIT_ROUTE"}
    assert not any(f"transit_{r}" in by_id for r in removed)
    add = parse_xml_elements(files.add_xml)
    buses = [e for e in add if e.tag == "vType" and e.get("vClass") == "bus"]
    assert [e.get("id") for e in buses] == ["simtj_bus"]
    assert {f.get("type") for f in flow_elems} == {"simtj_bus"}


# --- stops and graph on a real network (SUMO) ----------------------------------------------


def _build_tiny_net(tmp_path: Path, netconvert: str) -> Path:
    net = network(
        nodes=[node("A", 0, 0), node("B", 200, 0), node("C", 400, 0), node("D", 200, 200)],
        edges=[
            edge("ab", "A", "B", [(0, 0), (200, 0)]),
            edge("bc", "B", "C", [(200, 0), (400, 0)]),
            edge("bd", "B", "D", [(200, 0), (200, 200)], allow="passenger"),
        ],
    )
    files = write_plain(net)
    for suffix, data in (("nod", files.nod), ("edg", files.edg), ("con", files.con),
                         ("tll", files.tll), ("typ", files.typ or b"")):  # fmt: skip
        (tmp_path / f"t.{suffix}.xml").write_bytes(data)
    out = tmp_path / "tiny.net.xml"
    subprocess.run(
        [netconvert, "--node-files", str(tmp_path / "t.nod.xml"), "--edge-files",
         str(tmp_path / "t.edg.xml"), "--connection-files", str(tmp_path / "t.con.xml"),
         "--tllogic-files", str(tmp_path / "t.tll.xml"), "--type-files",
         str(tmp_path / "t.typ.xml"), "--offset.disable-normalization", "true",
         "--no-turnarounds", "true", "--output-file", str(out)],
        check=True, capture_output=True,
    )  # fmt: skip
    return out


def _stop_feature(stop_id: str, edge_id: str, lon: float, lat: float) -> StopFeature:
    return StopFeature.model_validate(
        {
            "type": "Feature",
            "id": stop_id,
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {"kind": "stop", "edgeId": edge_id},
        }
    )


@pytest.mark.sumo
def test_stops_are_placed_on_bus_lanes_and_paths_use_bus_connections(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    import sumolib

    net = sumolib.net.readNet(str(_build_tiny_net(tmp_path, sumo_binaries["netconvert"])))
    projection = SumoProjection(LOCATION.require("projParameter"), (0.0, 0.0))
    at = {name: projection.to_wgs84(x, 1.6) for name, x in (("near_start", 3.0), ("mid", 100.0))}
    features = {
        "s_ab": _stop_feature("s_ab", "ab", *at["mid"]),
        "s_near": _stop_feature("s_near", "ab", *at["near_start"]),
        "s_bd": _stop_feature("s_bd", "bd", *at["mid"]),
        "s_gone": _stop_feature("s_gone", "removed", *at["mid"]),
    }
    placed = place_stops(features, ["s_ab", "s_near"], net, projection)
    mid = placed["s_ab"]
    assert (mid.edge_id, mid.lane_id) == ("ab", "ab_0")
    assert mid.start_pos == pytest.approx(92.5, abs=0.2) and mid.end_pos == pytest.approx(
        107.5, abs=0.2
    )
    near = placed["s_near"]  # clipped to the start of the lane
    assert near.start_pos == 0.0 and near.end_pos == pytest.approx(10.5, abs=0.2)
    for stop_id in ("s_bd", "s_gone", "missing"):  # no bus lane, removed edge, unknown stop
        with pytest.raises(RunnerFailure) as raised:
            place_stops(features, [stop_id], net, projection)
        assert raised.value.detail_code == "STOP_UNPLACEABLE" and raised.value.code == (
            "UNKNOWN_REFERENCE"
        )
        assert raised.value.ids == (stop_id,)
    graph = BusGraph.from_sumolib(net)
    assert set(graph.lengths) == {"ab", "bc"}  # bd forbids buses
    assert graph.successors == {"ab": ("bc",)}
    assert shortest_bus_path(graph, "ab", "bc", 0, 0) == ("ab", "bc")
    assert shortest_bus_path(graph, "bc", "ab", 0, 0) is None


# --- 14.7 candidate id map -----------------------------------------------------------------


def _id_map(changes: list[IdChange]) -> CandidateIdMap:
    return build_candidate_id_map(
        run_id="run-a1", network_revision_id="net-a", scenario_version_id="v000001",
        changes=changes,
    )  # fmt: skip


def test_an_empty_patch_set_gives_an_empty_map() -> None:
    model = _id_map([])
    assert model.changes == []
    assert candidate_id_map_bytes(model).endswith(b"\n")
    assert b'"changes":[]' in candidate_id_map_bytes(model)


def test_direction_signal_and_transit_operations_give_the_expected_entries() -> None:
    ops = operations(
        [
            signal_op("op-2", "B", "phase-0", 30),
            signal_op("op-3", "B", "phase-1", 8),
            upsert_route_op("op-4", "osm-route-1", ["a", "b"], 10),
            upsert_route_op("op-5", "new-route", ["a", "b"], 10),
            remove_route_op("op-6", "osm-route-2"),
            remove_route_op("op-7", "osm-route-404"),
            direction_op("op-1", "e3"),
        ]
    )
    changes = [
        IdChange("EDGE", "e3", "REVERSED", ("op-1",)),
        *transit_and_signal_changes(ops, {"osm-route-1", "osm-route-2"}),
    ]
    model = _id_map(changes)
    assert [(c.kind, c.id, c.change, c.op_ids) for c in model.changes] == [
        ("EDGE", "e3", "REVERSED", ["op-1"]),
        ("ROUTE", "new-route", "ROUTE_ADDED", ["op-5"]),
        ("ROUTE", "osm-route-1", "ROUTE_REPLACED", ["op-4"]),
        ("ROUTE", "osm-route-2", "ROUTE_REMOVED", ["op-6"]),
        ("TLS_PROGRAM", "B", "PROGRAM_ADDED", ["op-2", "op-3"]),
    ]


def test_merge_unites_op_ids_and_sorts() -> None:
    merged = merge_changes(
        [
            IdChange("EDGE", "b", "REVERSED", ("op-2",)),
            IdChange("EDGE", "a", "REMOVED", ("op-3",)),
            IdChange("EDGE", "b", "REVERSED", ("op-1",)),
        ]
    )
    assert merged == [
        IdChange("EDGE", "a", "REMOVED", ("op-3",)),
        IdChange("EDGE", "b", "REVERSED", ("op-1", "op-2")),
    ]


def test_an_invalid_change_does_not_build() -> None:
    with pytest.raises(ValueError, match="contract"):
        _id_map([IdChange("EDGE", "bad id with spaces", "REVERSED", ("op-1",))])
