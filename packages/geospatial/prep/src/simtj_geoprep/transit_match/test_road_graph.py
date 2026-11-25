"""Road graph rules: direction, bus exemptions, access, corridor trimming."""

from __future__ import annotations

import numpy as np
import shapely

from simtj_geoprep.transit_match.fakes import grid_ways, origin_xy, way
from simtj_geoprep.transit_match.road_graph import (
    WayAccess,
    build_road_graph,
    way_access,
)


def test_two_way_default() -> None:
    assert way_access({"highway": "residential"}) == WayAccess(True, True)


def test_oneway_forward_and_backward() -> None:
    assert way_access({"highway": "primary", "oneway": "yes"}) == WayAccess(True, False)
    assert way_access({"highway": "primary", "oneway": "-1"}) == WayAccess(False, True)


def test_implied_oneway_roundabout_and_motorway_unless_overridden() -> None:
    assert way_access({"highway": "tertiary", "junction": "roundabout"}) == WayAccess(True, False)
    assert way_access({"highway": "motorway"}) == WayAccess(True, False)
    assert way_access({"highway": "motorway", "oneway": "no"}) == WayAccess(True, True)


def test_bus_exemption_reopens_contraflow_and_marks_it() -> None:
    for tags in (
        {"oneway:bus": "no"},
        {"oneway:psv": "no"},
        {"busway": "opposite_lane"},
    ):
        got = way_access({"highway": "secondary", "oneway": "yes", **tags})
        assert got == WayAccess(True, True, backward_contraflow=True), tags


def test_access_rules() -> None:
    assert way_access({"highway": "service"}) is None  # excluded class
    assert way_access({"highway": "footway"}) is None
    assert way_access({"highway": "residential", "access": "private"}) is None
    assert way_access({"highway": "residential", "access": "no", "bus": "designated"}) is not None
    assert way_access({"highway": "residential", "bus": "no"}) is None
    assert way_access({"highway": "residential", "area": "yes"}) is None


def test_build_graph_arc_counts_and_twins() -> None:
    ox, oy = origin_xy()
    ways = [
        way(1, [1, 2], [(ox, oy), (ox + 100, oy)]),  # two-way: 2 arcs
        way(2, [2, 3], [(ox + 100, oy), (ox + 200, oy)], {"oneway": "yes"}),  # 1 arc
    ]
    graph, stats = build_road_graph(ways)
    assert graph.arc_count == 3
    assert stats.ways_used == 2
    assert np.allclose(graph.length, 100.0, atol=0.2)
    # Only the two-way arcs have twins, and they point at each other.
    assert sorted(int(t) for t in graph.twin) == [-1, 0, 1]


def test_corridor_drops_far_ways_and_skips_bad_geometry() -> None:
    ox, oy = origin_xy()
    far = way(99, [9001, 9002], [(ox + 50_000, oy), (ox + 50_100, oy)])
    broken = {
        "type": "way",
        "id": 98,
        "nodes": [1, 2],
        "geometry": [None, None],
        "tags": {"highway": "residential"},
    }
    corridor = shapely.box(ox - 50, oy - 50, ox + 250, oy + 250)
    graph, stats = build_road_graph([*grid_ways(3, 3), far, broken], corridor=corridor)
    assert stats.ways_outside_corridor == 1
    assert stats.ways_skipped_no_geometry == 1
    assert 99 not in graph.way_access_by_id
    assert graph.arc_count == 2 * (3 * 2 + 3 * 2)  # 3 rows + 3 cols, 2 segments each, two-way
