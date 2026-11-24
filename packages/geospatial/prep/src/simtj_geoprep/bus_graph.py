"""Bus routing exactly as the simulation runner does it, for the preparation-time routability check.

``simtj_runner.patch.transit`` (``BusGraph``, ``shortest_bus_path``, ``place_stops``) builds the
bus path of a base route as the shortest bus path between consecutive stops. The runner imports
``simtj_geoprep`` (not the other way round), so the algorithm is mirrored here instead of
imported. ``test_catalog_injection.py::test_bus_graph_matches_the_runner`` compares both on the
Zona Río network, and a base route that passes this check cannot fail the runner with
``TRANSIT_UNROUTABLE/BASE``.

Keep this file in step with the runner: edges with at least one bus lane, connections whose from
and to lanes both allow buses, Dijkstra on edge length with ties broken by edge id.
"""

from __future__ import annotations

import heapq
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final

# Mirrors ``simtj_runner.patch.transit``.
TRANSIT_STOP_LENGTH_METERS: Final[float] = 15.0
MIN_STOP_LENGTH_METERS: Final[float] = 0.1


@dataclass(frozen=True)
class BusGraph:
    """Edges that allow buses, with their length, and the bus-permitting connections."""

    lengths: Mapping[str, float]
    successors: Mapping[str, tuple[str, ...]]

    @classmethod
    def from_sumolib(cls, net: Any) -> BusGraph:
        lengths: dict[str, float] = {}
        for edge in net.getEdges(withInternal=False):
            if any(lane.allows("bus") for lane in edge.getLanes()):
                lengths[edge.getID()] = float(edge.getLength())
        successors: dict[str, set[str]] = {}
        for edge in net.getEdges(withInternal=False):
            if edge.getID() not in lengths:
                continue
            for to_edge, connections in edge.getOutgoing().items():
                if to_edge.getID() not in lengths:
                    continue
                if any(
                    c.getFromLane().allows("bus") and c.getToLane().allows("bus")
                    for c in connections
                ):
                    successors.setdefault(edge.getID(), set()).add(to_edge.getID())
        return cls(lengths, {k: tuple(sorted(v)) for k, v in successors.items()})

    def path_length(self, path: tuple[str, ...]) -> float:
        return sum(self.lengths[e] for e in path)


def shortest_bus_path(
    graph: BusGraph, from_edge: str, to_edge: str, from_pos: float, to_pos: float
) -> tuple[str, ...] | None:
    """Dijkstra on edge length over bus-permitting connections, ties broken by edge id.

    When both stops are on one edge and ``to_pos >= from_pos`` the path is that edge; otherwise
    the path must leave the edge and come back to it. ``None`` when no path exists.
    """
    if from_edge not in graph.lengths or to_edge not in graph.lengths:
        return None
    heap: list[tuple[float, tuple[str, ...]]] = [(graph.lengths[from_edge], (from_edge,))]
    expanded: set[str] = set()
    while heap:
        cost, path = heapq.heappop(heap)
        node = path[-1]
        if node == to_edge and (len(path) > 1 or to_pos >= from_pos or from_edge != to_edge):
            return path
        if node in expanded:
            continue
        expanded.add(node)
        for successor in graph.successors.get(node, ()):
            if successor in graph.lengths:
                heapq.heappush(heap, (cost + graph.lengths[successor], (*path, successor)))
    return None


def runner_stop_span(position: float, lane_length: float) -> tuple[float, float]:
    """``(start_pos, end_pos)`` the runner gives a stop snapped at ``position``."""
    half = TRANSIT_STOP_LENGTH_METERS / 2
    return max(0.0, position - half), min(lane_length, position + half)
