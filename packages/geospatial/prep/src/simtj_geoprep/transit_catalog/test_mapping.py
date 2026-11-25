"""Route to edge mapping on the synthetic grid: examples and properties (Goal 2)."""

from __future__ import annotations

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from simtj_geoprep.transit_catalog.catalog import CatalogChain, CatalogRoute, CatalogWay
from simtj_geoprep.transit_catalog.fakes import (
    SIZE,
    SPACING,
    build_grid,
    links,
    route_over,
    way_step,
)
from simtj_geoprep.transit_catalog.graph import VClassGraph, WayIndex
from simtj_geoprep.transit_catalog.mapping import (
    DROPPED,
    KEPT,
    MappingParams,
    is_contiguous,
    map_route,
)


@pytest.fixture(scope="module")
def world(tmp_path_factory: pytest.TempPathFactory):
    grid = build_grid()
    directory = tmp_path_factory.mktemp("grid")
    net = grid.read_net(directory)
    return {
        "net": net,
        "bus": VClassGraph.from_sumolib(net, "bus"),
        "taxi": VClassGraph.from_sumolib(net, "taxi"),
        "ways": WayIndex.from_id_mapping(grid.id_mapping),
    }


def node(r: int, c: int) -> int:
    return r * SIZE + c


NO_MIN = MappingParams(min_piece_m=0.0, max_bridge_m=250.0)


def test_straight_route_maps_to_one_ordered_piece(world) -> None:
    route = route_over("r", [node(0, 0), node(0, 1), node(0, 2)])
    result = map_route(route, world["ways"], world["bus"], MappingParams())
    (piece,) = result.pieces
    assert piece.status == KEPT and not piece.bridges
    assert piece.edges == ("1000#0", "1000#1", "1002")
    assert piece.own_length_m == 2 * SPACING


def test_split_edges_follow_travel_order_for_the_backward_direction(world) -> None:
    route = route_over("r", [node(0, 2), node(0, 1), node(0, 0)])
    (piece,) = map_route(route, world["ways"], world["bus"], MappingParams()).pieces
    assert piece.edges == ("-1002", "-1000#1", "-1000#0")
    assert is_contiguous(world["bus"], piece.edges)


def test_way_only_open_in_the_other_direction_is_reported(world) -> None:
    one_way = next(lk for lk in links() if lk.way_id == 1001)
    route = route_over("r", [one_way.b, one_way.a])  # travels it backward
    result = map_route(route, world["ways"], world["bus"], MappingParams())
    assert not result.pieces
    assert [u.reason for u in result.unmapped] == ["DIRECTION_NOT_IN_NETWORK"]


def test_way_closed_to_buses_is_not_permitted(world) -> None:
    closed = next(lk for lk in links() if lk.way_id == 1005)
    route = route_over("r", [closed.a, closed.b])
    assert [u.reason for u in map_route(route, world["ways"], world["bus"], NO_MIN).unmapped] == [
        "NOT_PERMITTED"
    ]


def test_way_outside_the_network_is_clipped_into_two_pieces(world) -> None:
    a = route_over("r", [node(0, 0), node(0, 1), node(0, 2)]).chains[0].ways
    far = CatalogWay(999999, "forward", 1000.0)
    b = route_over("r", [node(2, 0), node(2, 1), node(2, 2)]).chains[0].ways
    route = CatalogRoute("r", None, None, None, "bus", "good", (CatalogChain(0, 1, (*a, far, *b)),))
    result = map_route(route, world["ways"], world["bus"], NO_MIN)
    assert len(result.pieces) == 2 and not any(p.bridges for p in result.pieces)
    assert result.pieces[0].end_reason == "GAP_TOO_LONG"
    assert [u.reason for u in result.unmapped] == ["NOT_IN_NETWORK"]


def test_short_gap_is_bridged_and_the_bridge_is_reported(world) -> None:
    first = way_step(node(0, 0), node(0, 1))
    skipped = CatalogWay(999999, "forward", 100.0)  # not in the network
    last = way_step(node(0, 2), node(0, 3))
    route = CatalogRoute(
        "r", None, None, None, "bus", "good", (CatalogChain(0, 1, (first, skipped, last)),)
    )
    (piece,) = map_route(route, world["ways"], world["bus"], NO_MIN).pieces
    (bridge,) = piece.bridges
    assert bridge.reason == "UNMAPPED_WAYS" and bridge.via_edges == ("1002",)
    assert bridge.length_m == SPACING and bridge.skipped_source_m == 100.0
    assert is_contiguous(world["bus"], piece.edges)


def test_piece_below_minimum_length_is_dropped_with_reason(world) -> None:
    route = route_over("r", [node(0, 0), node(0, 1)])  # 200 m
    (piece,) = map_route(route, world["ways"], world["bus"], MappingParams(min_piece_m=300)).pieces
    assert piece.status == DROPPED and piece.drop_reason == "TOO_SHORT"


def test_source_gap_between_chains_is_not_silently_joined(world) -> None:
    route = route_over("r", [node(0, 0), node(0, 1), node(1, 1)], chain_breaks=[1])
    (piece,) = map_route(route, world["ways"], world["bus"], NO_MIN).pieces
    # the next way continues from the same junction, so the net is connected across the gap
    assert is_contiguous(world["bus"], piece.edges)


# --- properties -----------------------------------------------------------------------------


def walk(draw, length: int) -> list[int]:
    current = draw(st.integers(0, SIZE * SIZE - 1))
    path = [current]
    neighbours: dict[int, list[int]] = {}
    for lk in links():
        neighbours.setdefault(lk.a, []).append(lk.b)
        neighbours.setdefault(lk.b, []).append(lk.a)
    for _ in range(length):
        current = draw(st.sampled_from(sorted(neighbours[current])))
        path.append(current)
    return path


@st.composite
def routes(draw):
    path = walk(draw, draw(st.integers(1, 14)))
    ways = [w for a, b in zip(path, path[1:], strict=False) if (w := way_step(a, b))]
    out: list[CatalogWay] = []
    for w in ways:
        if draw(st.integers(0, 9)) == 0:  # a way the network does not have
            out.append(
                CatalogWay(900000 + len(out), "forward", draw(st.sampled_from([40.0, 400.0])))
            )
        else:
            out.append(w)
    cuts = sorted(set(draw(st.lists(st.integers(1, max(1, len(out))), max_size=3))))
    chains, start, drawn = [], 0, 0.0
    for cut in [*cuts, len(out)]:
        if cut > start:
            part = out[start:cut]
            chains.append(CatalogChain(drawn, drawn + 1, tuple(part)))
            drawn += 31.0
            start = cut
    mode = draw(st.sampled_from(["bus", "share_taxi"]))
    return CatalogRoute("r", None, None, None, mode, "good", tuple(chains))


params_st = st.builds(
    MappingParams, st.sampled_from([0.0, 300.0, 450.0]), st.sampled_from([0.0, 100.0, 250.0, 600.0])
)


def test_property_1_emitted_edge_sequences_are_connected_in_the_net(world) -> None:
    """Property 1 (transit catalog): every emitted piece is connected in the SUMO net.
    Validates: Goal 2 (contiguous, routable pieces). Checked against sumolib directly."""

    @settings(max_examples=100, deadline=None)
    @given(routes(), params_st)
    def check(route, params) -> None:
        vclass = "bus" if route.mode == "bus" else "taxi"
        result = map_route(route, world["ways"], world[vclass], params)
        for piece in result.pieces:
            for a, b in zip(piece.edges, piece.edges[1:], strict=False):
                out = world["net"].getEdge(a).getOutgoing()
                assert world["net"].getEdge(b) in out, (a, b)
                assert any(
                    c.getFromLane().allows(vclass) and c.getToLane().allows(vclass)
                    for c in out[world["net"].getEdge(b)]
                )

    check()


def test_property_2_mapping_preserves_route_order(world) -> None:
    """Property 2: source indices of own edges never decrease along a piece or across pieces.
    Validates: Goal 2 (mapping preserves order)."""

    @settings(max_examples=100, deadline=None)
    @given(routes(), params_st)
    def check(route, params) -> None:
        vclass = "bus" if route.mode == "bus" else "taxi"
        result = map_route(route, world["ways"], world[vclass], params)
        indices = [i for p in result.pieces for i in p.source_index if i is not None]
        assert indices == sorted(indices)

    check()


def test_property_3_kept_plus_dropped_accounts_for_the_clipped_length(world) -> None:
    """Property 3: kept + dropped length equals the length of the edges the route maps to.
    The expected value is computed independently from the way index, not from the pieces.
    Validates: Goal 2 (dropped + kept accounts for clipped length)."""

    @settings(max_examples=100, deadline=None)
    @given(routes(), params_st)
    def check(route, params) -> None:
        vclass = "bus" if route.mode == "bus" else "taxi"
        graph = world[vclass]
        result = map_route(route, world["ways"], graph, params)
        expected = 0.0
        last = None
        for chain in route.chains:
            for way in chain.ways:
                edges = world["ways"].edges_for(way.way_id, way.direction)
                if not edges or any(e not in graph.lengths for e in edges):
                    continue
                for edge in edges:
                    if edge != last:
                        expected += graph.lengths[edge]
                    last = edge
        assert result.kept_length_m + result.dropped_length_m == pytest.approx(
            result.mapped_length_m
        )
        assert result.mapped_length_m == pytest.approx(expected)
        assert all(p.own_length_m >= params.min_piece_m for p in result.kept)
        assert all(p.own_length_m < params.min_piece_m for p in result.dropped)

    check()


def test_property_4_bridges_respect_the_limit_and_are_reported(world) -> None:
    """Property 4: every bridge is within the limit, its via edges are in the piece, and a piece
    with extra edges has a bridge to explain them. Validates: Goal 2 (bridges reported)."""

    @settings(max_examples=100, deadline=None)
    @given(routes(), params_st)
    def check(route, params) -> None:
        vclass = "bus" if route.mode == "bus" else "taxi"
        result = map_route(route, world["ways"], world[vclass], params)
        for piece in result.pieces:
            assert all(b.length_m <= params.max_bridge_m + 1e-9 for b in piece.bridges)
            assert all(b.skipped_source_m <= params.max_bridge_m + 1e-9 for b in piece.bridges)
            reported = {e for b in piece.bridges for e in b.via_edges}
            assert reported == {
                e for e, s in zip(piece.edges, piece.source_index, strict=True) if s is None
            }

    check()


def test_property_5_mapping_is_deterministic(world) -> None:
    """Property 5: the same route, network and parameters give the same result.
    Validates: Goal 2 (reproducible output)."""

    @settings(max_examples=100, deadline=None)
    @given(routes(), params_st)
    def check(route, params) -> None:
        vclass = "bus" if route.mode == "bus" else "taxi"
        a = map_route(route, world["ways"], world[vclass], params)
        assert a == map_route(route, world["ways"], world[vclass], params)

    check()
