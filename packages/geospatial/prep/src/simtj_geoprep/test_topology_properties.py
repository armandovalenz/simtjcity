"""Property 25 for the Topology_Validator (task 6.5)."""

from itertools import product

from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep.net_model import (
    NetConnection,
    NetEdge,
    NetJunction,
    NetLane,
    NetModel,
    NetPhase,
    NetTlsProgram,
)
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.topology import MAX_REPORTED_IDS, GateFailure, largest_scc, run_gates

SETTINGS = ConversionSettings()
PASSENGER = frozenset({"passenger"})


def _edge(i: str, area: bool) -> NetEdge:
    return NetEdge(i, "", (NetLane(f"{i}_0", PASSENGER),), area)


def _conn(a: str, b: str, j: str) -> NetConnection:
    return NetConnection(j, a, b, f"{a}_0", f"{b}_0")


def _expected(ids: list[str]) -> tuple[tuple[str, ...], int]:
    unique = sorted(set(ids))
    return tuple(unique[:MAX_REPORTED_IDS]), len(unique)


@st.composite
def _scenarios(draw: st.DrawFn) -> tuple[NetModel, list[GateFailure]]:
    ring_size = draw(st.integers(2, 70))
    ring = [f"r{i:03d}" for i in range(ring_size)]
    edges = [_edge(e, True) for e in ring]
    connections = [
        _conn(ring[i], ring[(i + 1) % ring_size], f"jr{i:03d}") for i in range(ring_size)
    ]
    junctions = [NetJunction(f"jr{i:03d}", f"tr{i:03d}", 2) for i in range(ring_size)]
    programs = [
        NetTlsProgram(f"tr{i:03d}", "0", (NetPhase(30.0, "GG"), NetPhase(4.0, "yy")))
        for i in range(ring_size)
    ]
    expected: list[GateFailure] = []

    if draw(st.booleans()):  # unreachable island of inStudyArea edges (a directed cycle)
        n = draw(st.integers(1, min(60, ring_size - 1)))
        island = [f"x{i:03d}" for i in range(n)]
        edges += [_edge(e, True) for e in island]
        connections += [_conn(island[i], island[(i + 1) % n], f"jx{i:03d}") for i in range(n)]
        ids, count = _expected(island)
        expected.append(GateFailure("UNREACHABLE_REGION", ids, count))

    if draw(st.booleans()):  # edges with no connections (outside the study area)
        n = draw(st.integers(1, 60))
        orphans = [f"o{i:03d}" for i in range(n)]
        edges += [_edge(e, False) for e in orphans]
        ids, count = _expected(orphans)
        expected.append(GateFailure("ORPHAN_EDGE", ids, count))

    if draw(st.booleans()):  # connections to a missing lane; junction IDs may repeat
        js = draw(st.lists(st.integers(0, 79), min_size=1, max_size=70))
        for k, j in enumerate(js):
            connections.append(NetConnection(f"jl{j:03d}", ring[0], ring[1], "r000_0", f"gone{k}"))
        ids, count = _expected([f"jl{j:03d}" for j in js])
        expected.append(GateFailure("LANE_DISCONTINUITY", ids, count))

    if draw(st.booleans()):  # signals: missing program, wrong state length, zero duration
        kinds = draw(
            st.lists(st.sampled_from(["missing", "length", "zero"]), min_size=1, max_size=60)
        )
        for k, kind in enumerate(kinds):
            jid, tid = f"js{k:03d}", f"ts{k:03d}"
            junctions.append(NetJunction(jid, tid, 2))
            if kind == "length":
                programs.append(NetTlsProgram(tid, "0", (NetPhase(10.0, "G"),)))
            elif kind == "zero":
                programs.append(NetTlsProgram(tid, "0", (NetPhase(0.0, "GG"),)))
        ids, count = _expected([f"js{k:03d}" for k in range(len(kinds))])
        expected.append(GateFailure("SIGNAL_UNRESOLVED", ids, count))

    net = NetModel(tuple(edges), tuple(connections), tuple(junctions), tuple(programs))
    return net, expected


@given(_scenarios())
def test_property_25_topology_gates_report_exactly_injected_failures(
    scenario: tuple[NetModel, list[GateFailure]],
) -> None:
    """Property 25. Validates: Requirements 9.8, 9.2, 9.3, 9.4, 9.5, 9.6."""
    net, expected = scenario
    assert run_gates(net, SETTINGS) == expected


def _naive_largest_component(nodes: list[str], arcs: set[tuple[str, str]]) -> frozenset[str]:
    reach = {n: {n} for n in nodes}
    changed = True
    while changed:
        changed = False
        for a, b in arcs:
            new = reach[b] - reach[a]
            if new:
                reach[a] |= new
                changed = True
    comps = {tuple(sorted(m for m in nodes if m in reach[n] and n in reach[m])) for n in nodes}
    best: tuple[str, ...] = ()
    for comp in comps:
        if len(comp) > len(best) or (len(comp) == len(best) and comp < best):
            best = comp
    return frozenset(best)


@given(
    st.integers(1, 8).flatmap(
        lambda n: st.tuples(
            st.just(n),
            st.sets(st.sampled_from(sorted(product(range(n), range(n)))), max_size=24),
        )
    )
)
def test_property_25_scc_equals_naive_reachability_model(
    graph: tuple[int, set[tuple[int, int]]],
) -> None:
    """Property 25 (SCC clause). Validates: Requirements 9.8, 9.2, 9.3."""
    n, raw_arcs = graph
    nodes = [f"n{i}" for i in range(n)]
    arcs = {(f"n{a}", f"n{b}") for a, b in raw_arcs}
    assert largest_scc(nodes, arcs) == _naive_largest_component(nodes, arcs)
