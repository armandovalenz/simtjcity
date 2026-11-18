"""Unreachable-stub pruning before the topology gates (Requirement 9.3a, amendment 2026-11-17).

Cutting a box out of a city leaves one-way stubs at the Buffered_Boundary: edges that are
attached to the road network but cannot be both entered and left. Requirement 9.3 rejects any
such edge inside the study area, so almost every real box failed with ``UNREACHABLE_REGION``.

``edges_to_prune`` picks, from one netconvert output, the edges the Network_Preparer removes in
the next netconvert pass:

* every vehicle-permitted normal edge outside the largest strongly connected component (the
  same component ``topology._unreachable_region`` uses) that is weakly connected to that
  component, so it is a stub of the main network, not a separate island; and
* every normal edge with no connection that was not already unconnected in the first pass,
  because the removal above orphaned it (for example a delivery-only service road whose only
  neighbours were stubs).

Separate islands and edges that were unconnected from the start are never pruned: the gates
still reject them, so severed roads keep failing (9.3, 9.4, user story 9).

Settings 1.3.0 adds one rule (``prune_margin_islands``): a vehicle-permitted island that has no
edge inside the study area (debris of the buffer, such as a cut-off ramp) is removed, because it
cannot affect the study area and would otherwise count against ``maxVehicleComponents``. An
island that touches the study area is never pruned; the gates still reject it.
"""

from __future__ import annotations

from collections.abc import Iterable

from .net_model import NetModel
from .topology import largest_scc

MAX_PRUNE_PASSES = 5  # measured: the first real dev box (Cuatemochas) converged in 3 passes


def unconnected_edges(net: NetModel) -> frozenset[str]:
    """Normal edges that appear in no connection between two normal edges."""
    normal = {e.edge_id for e in net.edges if e.is_normal}
    connected: set[str] = set()
    for c in net.connections:
        if c.from_edge_id in normal and c.to_edge_id in normal:
            connected.add(c.from_edge_id)
            connected.add(c.to_edge_id)
    return frozenset(normal - connected)


def _weak_component(start: Iterable[str], arcs: Iterable[tuple[str, str]]) -> set[str]:
    adjacent: dict[str, set[str]] = {}
    for a, b in arcs:
        adjacent.setdefault(a, set()).add(b)
        adjacent.setdefault(b, set()).add(a)
    seen: set[str] = set()
    pending = list(start)
    while pending:
        node = pending.pop()
        if node in seen:
            continue
        seen.add(node)
        pending.extend(adjacent.get(node, ()))
    return seen


def margin_islands(net: NetModel) -> frozenset[str]:
    """Vehicle-permitted edges whose weak component (over connections) has no study-area edge.

    Empty when no vehicle-permitted edge is in the study area: the gates reject that network.
    """
    permitted = {e.edge_id: e for e in net.edges if e.is_normal and e.is_vehicle_permitted}
    study = {i for i, e in permitted.items() if e.in_study_area}
    if not study:
        return frozenset()
    arcs = [
        (c.from_edge_id, c.to_edge_id)
        for c in net.connections
        if c.from_edge_id in permitted and c.to_edge_id in permitted
    ]
    return frozenset(set(permitted) - _weak_component(study, arcs))


def edges_to_prune(
    net: NetModel, baseline_unconnected: frozenset[str], prune_margin_islands: bool = False
) -> frozenset[str]:
    """The edge IDs to remove in the next netconvert pass; empty when nothing is left to prune.

    ``baseline_unconnected`` is ``unconnected_edges`` of the first netconvert output.
    """
    permitted = {e.edge_id for e in net.edges if e.is_normal and e.is_vehicle_permitted}
    arcs = [
        (c.from_edge_id, c.to_edge_id)
        for c in net.connections
        if c.from_edge_id in permitted and c.to_edge_id in permitted
    ]
    core = largest_scc(permitted, arcs)
    attached = _weak_component(core, arcs) if core else set()
    stubs = {e for e in permitted if e not in core and e in attached}
    orphaned = unconnected_edges(net) - baseline_unconnected
    islands = margin_islands(net) if prune_margin_islands else frozenset()
    return frozenset(stubs | orphaned | islands)
