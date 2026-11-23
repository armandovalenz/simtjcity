"""Properties of the map matcher over generated synthetic grids and drawn lines.

Generators: 5x5 street grids (100 m blocks, invented), random walks along them without
immediate reversal, 0 to 15 m vertex noise. Budget: the central Hypothesis profile (100 runs).
"""

from __future__ import annotations

import numpy as np
import shapely
from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep.transit_match.fakes import grid_ways, grid_xy, route_feature
from simtj_geoprep.transit_match.hmm import chain_polyline, match_line
from simtj_geoprep.transit_match.params import MatchParams, QualityThresholds
from simtj_geoprep.transit_match.pipeline import match_route, oneway_violations
from simtj_geoprep.transit_match.road_graph import RoadGraph, build_road_graph, metric_transformers

PARAMS = MatchParams()
SIZE = 5
OSM = {"source": "osm", "license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors"}
TWO_WAY, _ = build_road_graph(grid_ways(SIZE, SIZE))
STEPS = [(1, 0), (-1, 0), (0, 1), (0, -1)]


@st.composite
def walks(draw: st.DrawFn) -> np.ndarray:
    col = draw(st.integers(0, SIZE - 1))
    row = draw(st.integers(0, SIZE - 1))
    points = [(col, row)]
    prev: tuple[int, int] | None = None
    for _ in range(draw(st.integers(2, 6))):
        options = [
            s
            for s in STEPS
            if 0 <= col + s[0] < SIZE
            and 0 <= row + s[1] < SIZE
            and (prev is None or (s[0], s[1]) != (-prev[0], -prev[1]))
        ]
        if not options:
            break
        prev = draw(st.sampled_from(options))
        col, row = col + prev[0], row + prev[1]
        points.append((col, row))
    noise = st.floats(-15.0, 15.0, allow_nan=False, allow_infinity=False)
    xy = [(grid_xy(c, r)[0] + draw(noise), grid_xy(c, r)[1] + draw(noise)) for c, r in points]
    return np.array(xy, dtype=float)


def _assert_connected(graph: RoadGraph, result) -> None:  # type: ignore[no-untyped-def]
    for chain in result.chains:
        ts = chain.traversals
        for a, b in zip(ts, ts[1:], strict=False):
            assert abs(a.hi - graph.length[a.arc]) < 1e-6, "a traversal must run to its arc end"
            assert b.lo == 0.0, "the next traversal must start at its arc tail"
            assert graph.head[a.arc] == graph.tail[b.arc], "consecutive arcs must share a node"
        for t in ts:
            assert 0.0 <= t.lo <= t.hi <= graph.length[t.arc] + 1e-6


@given(walks())
def test_property_1_matched_path_is_connected_in_the_directed_graph(drawn: np.ndarray) -> None:
    """Property 1: consecutive traversals are directed arcs sharing a node.
    Validates: map-matching requirement 3 (paths over the directed graph)."""
    _, result, _ = match_line(TWO_WAY, drawn, PARAMS)
    _assert_connected(TWO_WAY, result)


@given(walks())
def test_property_2_every_output_coordinate_lies_on_a_graph_edge(drawn: np.ndarray) -> None:
    """Property 2: each WGS84 output vertex, projected back, is within 5 cm of a road arc.
    Validates: map-matching requirement 5 (output snapped to real streets)."""
    feature = match_route(TWO_WAY, route_feature(drawn), drawn, PARAMS, QualityThresholds(), OSM)
    geometry = feature["geometry"]
    parts = (
        [geometry["coordinates"]] if geometry["type"] == "LineString" else geometry["coordinates"]
    )
    forward, _ = metric_transformers()
    for part in parts:
        arr = np.array(part, dtype=float)
        x, y = forward.transform(arr[:, 0], arr[:, 1])
        pts = shapely.points(np.column_stack([x, y]))
        nearest = TWO_WAY.tree.query_nearest(pts, return_distance=True, all_matches=False)
        assert float(nearest[1].max()) < 0.05


@given(walks())
def test_property_3_reversing_a_two_way_only_case_is_symmetric(drawn: np.ndarray) -> None:
    """Property 3: on a two-way-only graph, matching the reversed line gives the same path.
    Validates: map-matching requirement 4 (orientation does not invent routes)."""
    _, fwd, _ = match_line(TWO_WAY, drawn, PARAMS)
    _, rev, _ = match_line(TWO_WAY, drawn[::-1].copy(), PARAMS)
    assert abs(fwd.matched_ratio - rev.matched_ratio) < 0.05
    if fwd.chains and rev.chains and len(fwd.chains) == 1 and len(rev.chains) == 1:
        a = shapely.linestrings(chain_polyline(TWO_WAY, fwd.chains[0]))
        b = shapely.linestrings(chain_polyline(TWO_WAY, rev.chains[0]))
        # Measured over 1000 generated cases: max 14 m, at the line ends, where the end sample can
        # snap to either side of a junction. Bound is below one 30 m sample step.
        assert shapely.hausdorff_distance(a, b) < 20.0


@given(
    walks(),
    st.sets(st.integers(0, SIZE - 1), max_size=3),
    st.sets(st.integers(0, SIZE - 1), max_size=3),
)
def test_property_4_no_one_way_violations_and_gaps_plus_matches_cover_the_line(
    drawn: np.ndarray, oneway_rows: set[int], oneway_cols: set[int]
) -> None:
    """Property 4: matched paths never run against a one-way rule, and the matched and gap
    lengths add up to the drawn length. Validates: requirements 2 and 3 (directed graph, gaps)."""
    graph, _ = build_road_graph(
        grid_ways(SIZE, SIZE, oneway_rows=oneway_rows, oneway_cols=oneway_cols)
    )
    _, result, both = match_line(graph, drawn, PARAMS)
    _assert_connected(graph, result)
    for o in both.values():
        assert oneway_violations(graph, o.chains) == 0
        covered = o.matched_drawn_m + sum(g.length_m for g in o.gaps)
        assert abs(covered - o.drawn_length_m) < 1e-6
        assert 0.0 <= o.matched_ratio <= 1.0 + 1e-9
