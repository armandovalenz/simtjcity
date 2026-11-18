"""Topology_Validator (Requirement 9): pure gates over a ``NetModel``.

Every gate runs on every call (9.8). Each failure lists the first ``MAX_REPORTED_IDS`` affected
IDs in sorted order and the full affected ``count``.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

from simtj_contracts._generated.constants import MAX_REASON_IDS

from .net_model import NetModel
from .settings import ConversionSettings

MAX_REPORTED_IDS = MAX_REASON_IDS  # the StudyArea contract's per-reason id cap

GateReason = Literal[
    "UNREACHABLE_REGION",
    "ORPHAN_EDGE",
    "LANE_DISCONTINUITY",
    "SIGNAL_UNRESOLVED",
    # Quality gates of settings 1.3.0 (``quality.py``).
    "EXTENT_EXCEEDED",
    "TOO_MANY_COMPONENTS",
    "DEAD_END_SHARE",
    "LOW_NAME_COVERAGE",
    "SERVICE_EDGE_SHARE",
]


@dataclass(frozen=True)
class GateFailure:
    reason: GateReason
    ids: tuple[str, ...]  # edgeId values, or junctionId values for the last two gates
    count: int


def _failure(reason: GateReason, affected: Iterable[str]) -> GateFailure | None:
    unique = sorted(set(affected))
    if not unique:
        return None
    return GateFailure(reason, tuple(unique[:MAX_REPORTED_IDS]), len(unique))


def largest_scc(nodes: Iterable[str], arcs: Iterable[tuple[str, str]]) -> frozenset[str]:
    """Largest strongly connected component (iterative Tarjan).

    Ties on size go to the component with the smallest sorted ID tuple, so the result is
    deterministic. Arcs with an endpoint outside ``nodes`` are ignored.
    """
    node_set = set(nodes)
    succ: dict[str, list[str]] = {n: [] for n in node_set}
    for a, b in arcs:
        if a in node_set and b in node_set:
            succ[a].append(b)
    for n in succ:
        succ[n].sort()

    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    best: tuple[str, ...] = ()
    counter = 0
    for root in sorted(node_set):
        if root in index:
            continue
        index[root] = low[root] = counter
        counter += 1
        stack.append(root)
        on_stack.add(root)
        work: list[tuple[str, int]] = [(root, 0)]
        while work:
            node, i = work.pop()
            if i < len(succ[node]):
                work.append((node, i + 1))
                nxt = succ[node][i]
                if nxt not in index:
                    index[nxt] = low[nxt] = counter
                    counter += 1
                    stack.append(nxt)
                    on_stack.add(nxt)
                    work.append((nxt, 0))
                elif nxt in on_stack:
                    low[node] = min(low[node], index[nxt])
                continue
            if work:
                parent = work[-1][0]
                low[parent] = min(low[parent], low[node])
            if low[node] == index[node]:
                comp: list[str] = []
                while True:
                    member = stack.pop()
                    on_stack.discard(member)
                    comp.append(member)
                    if member == node:
                        break
                comp.sort()
                if len(comp) > len(best) or (len(comp) == len(best) and tuple(comp) < best):
                    best = tuple(comp)
    return frozenset(best)


def _unreachable_region(net: NetModel, settings: ConversionSettings) -> GateFailure | None:
    permitted = {e.edge_id: e for e in net.edges if e.is_normal and e.is_vehicle_permitted}
    arcs = [
        (c.from_edge_id, c.to_edge_id)
        for c in net.connections
        if c.from_edge_id in permitted and c.to_edge_id in permitted
    ]
    core = largest_scc(permitted, arcs)
    in_area = [e.edge_id for e in permitted.values() if e.in_study_area]
    outside = [i for i in in_area if i not in core]
    if not in_area or len(outside) / len(in_area) <= settings.max_unreachable_edge_share:
        return None
    return _failure("UNREACHABLE_REGION", outside)


def _orphan_edges(net: NetModel) -> GateFailure | None:
    """An edge with no connection. Only edges that matter are judged: vehicle-permitted ones, or
    any edge inside the study area. Non-drivable fragments outside it (for example a footway or
    a delivery-only service piece in the buffer) cannot sever a simulated road, so they do not
    fail a build."""
    normal = {e.edge_id for e in net.edges if e.is_normal}
    judged = {
        e.edge_id for e in net.edges if e.is_normal and (e.is_vehicle_permitted or e.in_study_area)
    }
    connected: set[str] = set()
    for c in net.connections:
        if c.from_edge_id in normal and c.to_edge_id in normal:
            connected.add(c.from_edge_id)
            connected.add(c.to_edge_id)
    return _failure("ORPHAN_EDGE", judged - connected)


def _lane_discontinuity(net: NetModel) -> GateFailure | None:
    lanes = {lane.lane_id for e in net.edges for lane in e.lanes}
    return _failure(
        "LANE_DISCONTINUITY",
        (
            c.junction_id
            for c in net.connections
            if c.from_lane_id not in lanes or c.to_lane_id not in lanes
        ),
    )


def _signal_unresolved(net: NetModel) -> GateFailure | None:
    programs: dict[str, list] = {}
    for p in net.tls_programs:
        programs.setdefault(p.tls_id, []).append(p)
    bad: list[str] = []
    for j in net.junctions:
        if j.tls_id is None:
            continue
        own = programs.get(j.tls_id, [])
        if not own or any(
            sum(ph.duration for ph in p.phases) <= 0
            or any(len(ph.state) != j.controlled_link_count for ph in p.phases)
            for p in own
        ):
            bad.append(j.junction_id)
    return _failure("SIGNAL_UNRESOLVED", bad)


def run_gates(net: NetModel, settings: ConversionSettings) -> list[GateFailure]:
    """Run every gate and return one ``GateFailure`` per failed gate, in a fixed order."""
    results = (
        _unreachable_region(net, settings),
        _orphan_edges(net),
        _lane_discontinuity(net),
        _signal_unresolved(net),
    )
    return [r for r in results if r is not None]
