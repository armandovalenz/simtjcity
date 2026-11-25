"""Network side of the catalog application: a vClass-aware edge graph and the OSM way index.

The graph is read with sumolib (``net.getEdges`` / ``getOutgoing``), the same source the runner's
``BusGraph`` uses, generalised to any vehicle class because share taxis are not buses.
"""

from __future__ import annotations

import heapq
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

_EDGE_ID = re.compile(r"^(-?)(\d+)(?:#(\d+))?$")


@dataclass(frozen=True)
class VClassGraph:
    """Edges that allow ``vclass`` with their length, and the permitted connections."""

    vclass: str
    lengths: Mapping[str, float]
    successors: Mapping[str, tuple[str, ...]]

    @classmethod
    def from_sumolib(cls, net: Any, vclass: str) -> VClassGraph:
        lengths: dict[str, float] = {}
        for edge in net.getEdges(withInternal=False):
            if any(lane.allows(vclass) for lane in edge.getLanes()):
                lengths[edge.getID()] = float(edge.getLength())
        successors: dict[str, set[str]] = {}
        for edge in net.getEdges(withInternal=False):
            if edge.getID() not in lengths:
                continue
            for to_edge, connections in edge.getOutgoing().items():
                if to_edge.getID() not in lengths:
                    continue
                if any(
                    c.getFromLane().allows(vclass) and c.getToLane().allows(vclass)
                    for c in connections
                ):
                    successors.setdefault(edge.getID(), set()).add(to_edge.getID())
        return cls(vclass, lengths, {k: tuple(sorted(v)) for k, v in successors.items()})

    def connected(self, a: str, b: str) -> bool:
        return b in self.successors.get(a, ())

    def shortest_path(
        self, source: str, target: str, max_length_m: float
    ) -> tuple[str, ...] | None:
        """Interior edges strictly between ``source`` and ``target`` on the shortest permitted
        path whose interior length is at most ``max_length_m``; ``None`` when there is none.
        Ties break on edge ID, so the result is deterministic."""
        if source == target or source not in self.lengths or target not in self.lengths:
            return None
        heap: list[tuple[float, tuple[str, ...]]] = [(0.0, (source,))]
        done: set[str] = set()
        while heap:
            cost, path = heapq.heappop(heap)
            node = path[-1]
            if node == target:
                return path[1:-1]
            if node in done:
                continue
            done.add(node)
            for nxt in self.successors.get(node, ()):
                add = 0.0 if nxt == target else self.lengths[nxt]
                if cost + add <= max_length_m and nxt not in done:
                    heapq.heappush(heap, (cost + add, (*path, nxt)))
        return None


@dataclass(frozen=True)
class WayIndex:
    """OSM way id -> ordered SUMO edges per travel direction, from ``id-mapping.json``."""

    forward: Mapping[int, tuple[str, ...]]
    backward: Mapping[int, tuple[str, ...]]

    @classmethod
    def from_id_mapping(cls, id_mapping: Mapping[str, Any]) -> WayIndex:
        groups: dict[tuple[int, str], list[tuple[int, str]]] = {}
        for entry in id_mapping.get("edges", []):
            if entry.get("reason") == "RAMP_GUESS":
                continue  # synthetic ramp edges are not the way's own carriageway
            match = _EDGE_ID.match(entry["edgeId"])
            if match is None:
                continue
            sign = "backward" if match.group(1) else "forward"
            split = int(match.group(3)) if match.group(3) is not None else 0
            for way in entry.get("osmWayIds", []):
                groups.setdefault((int(way), sign), []).append((split, entry["edgeId"]))
        forward: dict[int, tuple[str, ...]] = {}
        backward: dict[int, tuple[str, ...]] = {}
        for (way, sign), items in groups.items():
            ordered = sorted(items, reverse=(sign == "backward"))
            target = backward if sign == "backward" else forward
            target[way] = tuple(edge for _split, edge in ordered)
        return cls(forward, backward)

    def edges_for(self, way_id: int, direction: str) -> tuple[str, ...]:
        table = self.forward if direction == "forward" else self.backward
        return table.get(way_id, ())

    def knows(self, way_id: int) -> bool:
        return way_id in self.forward or way_id in self.backward


def dedupe_consecutive(edges: Iterable[str]) -> list[str]:
    out: list[str] = []
    for edge in edges:
        if not out or out[-1] != edge:
            out.append(edge)
    return out
