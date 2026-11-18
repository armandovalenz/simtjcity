"""Unit tests for unreachable-stub pruning (Requirement 9.3a, amendment 2026-11-17)."""

from simtj_geoprep.net_model import NetConnection, NetEdge, NetLane, NetModel
from simtj_geoprep.prune import edges_to_prune, unconnected_edges

PASSENGER = frozenset({"passenger"})
DELIVERY_ONLY = frozenset({"pedestrian", "delivery", "bicycle"})


def _edge(i: str, allow: frozenset[str] = PASSENGER) -> NetEdge:
    return NetEdge(i, "", (NetLane(f"{i}_0", allow),), True)


def _conn(a: str, b: str) -> NetConnection:
    return NetConnection("j", a, b, f"{a}_0", f"{b}_0")


def _net(edges: list[NetEdge], arcs: list[tuple[str, str]]) -> NetModel:
    return NetModel(tuple(edges), tuple(_conn(a, b) for a, b in arcs), (), ())


# A two-way loop a <-> b is the core; `stub` can be entered from it but never left.
LOOP = [("a", "b"), ("b", "a")]


def test_a_one_way_stub_attached_to_the_core_is_pruned() -> None:
    net = _net([_edge("a"), _edge("b"), _edge("stub")], [*LOOP, ("a", "stub")])
    assert edges_to_prune(net, unconnected_edges(net)) == {"stub"}


def test_a_strongly_connected_network_prunes_nothing() -> None:
    net = _net([_edge("a"), _edge("b")], LOOP)
    assert edges_to_prune(net, unconnected_edges(net)) == frozenset()


def test_a_separate_island_is_kept_so_the_gate_still_rejects_it() -> None:
    # The island c <-> d is its own component: severed roads must keep failing (9.3).
    net = _net(
        [_edge("a"), _edge("b"), _edge("c"), _edge("d")],
        [*LOOP, ("c", "d"), ("d", "c")],
    )
    assert edges_to_prune(net, unconnected_edges(net)) == frozenset()


def test_an_edge_unconnected_from_the_start_is_kept_so_orphan_edge_still_fails() -> None:
    net = _net([_edge("a"), _edge("b"), _edge("lonely")], LOOP)
    assert edges_to_prune(net, unconnected_edges(net)) == frozenset()


def test_a_non_vehicle_edge_orphaned_by_an_earlier_pass_is_pruned() -> None:
    # Pass 1 had `service` (delivery-only) connected to `stub`; pass 2 removed `stub`, so
    # `service` lost its only connection. It was not unconnected in pass 1, so it goes too.
    first = _net(
        [_edge("a"), _edge("b"), _edge("stub"), _edge("service", DELIVERY_ONLY)],
        [*LOOP, ("a", "stub"), ("stub", "service")],
    )
    baseline = unconnected_edges(first)
    second = _net([_edge("a"), _edge("b"), _edge("service", DELIVERY_ONLY)], LOOP)
    assert edges_to_prune(second, baseline) == {"service"}


def test_non_vehicle_edges_are_never_pruned_for_reachability() -> None:
    # A footpath-like edge connected to the core is not a stub: only passenger edges count.
    net = _net(
        [_edge("a"), _edge("b"), _edge("path", DELIVERY_ONLY)],
        [*LOOP, ("a", "path")],
    )
    assert edges_to_prune(net, unconnected_edges(net)) == frozenset()


# --- margin islands (settings 1.3.0, Requirement 9.3a) -------------------------------------
def _area_edge(i: str, in_area: bool) -> NetEdge:
    return NetEdge(i, "", (NetLane(f"{i}_0", PASSENGER),), in_area)


def test_an_island_outside_the_study_area_is_pruned_with_margin_islands_on() -> None:
    net = _net(
        [
            _area_edge("a", True),
            _area_edge("b", True),
            _area_edge("c", False),
            _area_edge("d", False),
        ],
        [*LOOP, ("c", "d"), ("d", "c")],
    )
    assert edges_to_prune(net, unconnected_edges(net), prune_margin_islands=True) == {"c", "d"}
    assert edges_to_prune(net, unconnected_edges(net)) == frozenset()  # off: unchanged behaviour


def test_an_island_that_touches_the_study_area_is_never_pruned() -> None:
    net = _net(
        [
            _area_edge("a", True),
            _area_edge("b", True),
            _area_edge("c", True),
            _area_edge("d", False),
        ],
        [*LOOP, ("c", "d"), ("d", "c")],
    )
    assert edges_to_prune(net, unconnected_edges(net), prune_margin_islands=True) == frozenset()


def test_nothing_is_pruned_when_no_vehicle_edge_is_in_the_study_area() -> None:
    net = _net([_area_edge("a", False), _area_edge("b", False)], LOOP)
    assert edges_to_prune(net, unconnected_edges(net), prune_margin_islands=True) == frozenset()
