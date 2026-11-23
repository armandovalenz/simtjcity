"""Translate one catalog route (OSM way sequence) into contiguous, routable SUMO edge pieces.

Rules (geospatial.md, "Applying patch sets": transit order must be routable in the permitted
direction):

* a way maps to the SUMO edges that carry it in the travelled direction, in travel order;
* a way absent from the network is clipped: it ends the current piece unless the unmapped source
  length is short enough to bridge;
* consecutive edges must be joined by a permitted connection; otherwise a bounded shortest-path
  bridge is tried, and every bridge is reported;
* pieces whose own (non-bridge) length is below ``min_piece_m`` are dropped and reported.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Final

from simtj_geoprep.transit_catalog.catalog import CatalogRoute
from simtj_geoprep.transit_catalog.graph import VClassGraph, WayIndex, dedupe_consecutive

KEPT: Final = "KEPT"
DROPPED: Final = "DROPPED"
TOO_SHORT: Final = "TOO_SHORT"


@dataclass(frozen=True)
class MappingParams:
    min_piece_m: float = 300.0
    max_bridge_m: float = 150.0

    def validate(self) -> MappingParams:
        if not (self.min_piece_m >= 0 and self.max_bridge_m >= 0):
            raise ValueError("min_piece_m and max_bridge_m must be >= 0")
        return self


@dataclass(frozen=True)
class Bridge:
    from_edge: str
    to_edge: str
    via_edges: tuple[str, ...]
    length_m: float  # length of the via edges; 0 when the edges are directly connected
    skipped_source_m: float  # source route length with no edge in the network
    reason: str  # SOURCE_GAP | UNMAPPED_WAYS | NOT_CONNECTED


@dataclass(frozen=True)
class Piece:
    edges: tuple[str, ...]
    source_index: tuple[int | None, ...]  # unit index of each edge; None for bridge edges
    own_length_m: float
    bridge_length_m: float
    bridges: tuple[Bridge, ...]
    start_reason: str | None
    end_reason: str | None
    status: str = KEPT
    drop_reason: str | None = None


@dataclass(frozen=True)
class UnmappedWay:
    way_id: int
    direction: str
    reason: str  # NOT_IN_NETWORK | DIRECTION_NOT_IN_NETWORK | NOT_PERMITTED
    length_m: float


@dataclass(frozen=True)
class RouteResult:
    route_id: str
    mode: str
    tier: str
    source_length_m: float
    pieces: tuple[Piece, ...]
    unmapped: tuple[UnmappedWay, ...] = field(default=())

    @property
    def kept(self) -> tuple[Piece, ...]:
        return tuple(p for p in self.pieces if p.status == KEPT)

    @property
    def dropped(self) -> tuple[Piece, ...]:
        return tuple(p for p in self.pieces if p.status == DROPPED)

    @property
    def mapped_length_m(self) -> float:
        return sum(p.own_length_m for p in self.pieces)

    @property
    def kept_length_m(self) -> float:
        return sum(p.own_length_m for p in self.kept)

    @property
    def dropped_length_m(self) -> float:
        return sum(p.own_length_m for p in self.dropped)


class _Builder:
    def __init__(self, graph: VClassGraph, params: MappingParams) -> None:
        self.graph = graph
        self.params = params
        self.pieces: list[Piece] = []
        self.edges: list[str] = []
        self.src: list[int | None] = []
        self.bridges: list[Bridge] = []
        self.start_reason: str | None = None

    def _length(self, edges: Sequence[str]) -> float:
        return sum(self.graph.lengths[e] for e in edges)

    def start(self, edge: str, unit: int, reason: str | None) -> None:
        self.edges, self.src, self.bridges = [edge], [unit], []
        self.start_reason = reason

    def close(self, end_reason: str | None) -> None:
        if not self.edges:
            return
        own = self._length([e for e, s in zip(self.edges, self.src, strict=True) if s is not None])
        bridge = self._length([e for e, s in zip(self.edges, self.src, strict=True) if s is None])
        short = own < self.params.min_piece_m
        self.pieces.append(
            Piece(
                edges=tuple(self.edges),
                source_index=tuple(self.src),
                own_length_m=own,
                bridge_length_m=bridge,
                bridges=tuple(self.bridges),
                start_reason=self.start_reason,
                end_reason=end_reason,
                status=DROPPED if short else KEPT,
                drop_reason=TOO_SHORT if short else None,
            )
        )
        self.edges, self.src, self.bridges = [], [], []

    def add(self, edge: str, unit: int, gap_m: float, gap_reason: str | None) -> None:
        if not self.edges:
            self.start(edge, unit, gap_reason)
            return
        last = self.edges[-1]
        if edge == last:
            return
        direct = self.graph.connected(last, edge)
        if direct and gap_m == 0:
            self.edges.append(edge)
            self.src.append(unit)
            return
        reason = gap_reason or "NOT_CONNECTED"
        if gap_m <= self.params.max_bridge_m:
            via: tuple[str, ...] | None = (
                () if direct else self.graph.shortest_path(last, edge, self.params.max_bridge_m)
            )
            if via is not None:
                length = self._length(via)
                self.bridges.append(Bridge(last, edge, via, length, gap_m, reason))
                for v in via:
                    self.edges.append(v)
                    self.src.append(None)
                self.edges.append(edge)
                self.src.append(unit)
                return
            reason = "NO_BRIDGE_WITHIN_LIMIT"
        else:
            reason = "GAP_TOO_LONG"
        self.close(reason)
        self.start(edge, unit, reason)


def map_route(
    route: CatalogRoute, ways: WayIndex, graph: VClassGraph, params: MappingParams
) -> RouteResult:
    """Map one route; pure and deterministic."""
    builder = _Builder(graph, params)
    unmapped: list[UnmappedWay] = []
    gap_m, gap_reason = 0.0, None
    unit = -1
    source_length = 0.0
    previous_to: float | None = None
    for chain in route.chains:
        if previous_to is not None:
            gap_m += max(0.0, chain.from_drawn_m - previous_to)
            gap_reason = gap_reason or "SOURCE_GAP"
        previous_to = chain.to_drawn_m
        for way in chain.ways:
            unit += 1
            source_length += way.length_m
            edges = dedupe_consecutive(ways.edges_for(way.way_id, way.direction))
            reason: str | None = None
            if not edges:
                reason = (
                    "NOT_IN_NETWORK" if not ways.knows(way.way_id) else "DIRECTION_NOT_IN_NETWORK"
                )
            elif any(e not in graph.lengths for e in edges):
                reason = "NOT_PERMITTED"
            if reason is not None:
                unmapped.append(UnmappedWay(way.way_id, way.direction, reason, way.length_m))
                gap_m += way.length_m
                gap_reason = gap_reason or "UNMAPPED_WAYS"
                continue
            for edge in edges:
                builder.add(edge, unit, gap_m, gap_reason)
                gap_m, gap_reason = 0.0, None
    builder.close("END_OF_ROUTE")
    return RouteResult(
        route_id=route.route_id,
        mode=route.mode,
        tier=route.tier,
        source_length_m=source_length,
        pieces=tuple(builder.pieces),
        unmapped=tuple(unmapped),
    )


def is_contiguous(graph: VClassGraph, edges: Sequence[str]) -> bool:
    """True when every consecutive pair is joined by a permitted connection."""
    return all(graph.connected(a, b) for a, b in zip(edges, edges[1:], strict=False))
