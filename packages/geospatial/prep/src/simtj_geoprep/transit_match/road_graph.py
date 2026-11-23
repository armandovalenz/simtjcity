"""Directed drivable road graph from Overpass ``out geom`` ways (OSM, ODbL).

Every distance is in the explicit metric CRS (``METRIC_CRS``); WGS84 ``[lon, lat]`` appears only
at the input and output boundaries. Each OSM way is split at its nodes into straight arcs, one
per permitted travel direction, so one-way rules are enforced by which arcs exist.
"""

from __future__ import annotations

import heapq
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np
import shapely
from pyproj import Transformer
from shapely import STRtree

from simtj_geoprep.transit_match.params import METRIC_CRS, WGS84_CRS

# Motorway..residential plus links. ``service`` is excluded until a route needs it.
DRIVABLE_HIGHWAYS = (
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
)
_DRIVABLE = frozenset(DRIVABLE_HIGHWAYS)
_FORWARD_VALUES = frozenset({"yes", "true", "1"})
_BACKWARD_VALUES = frozenset({"-1", "reverse"})
_TWO_WAY_VALUES = frozenset({"no", "false", "0"})
_OPPOSITE_BUSWAY = frozenset({"opposite_lane", "opposite_track"})
_ALLOWED = frozenset({"yes", "designated", "permissive"})


@dataclass(frozen=True, slots=True)
class WayAccess:
    """Which directions a bus-like vehicle may travel along a way's node order."""

    forward: bool
    backward: bool
    forward_contraflow: bool = False
    backward_contraflow: bool = False


def way_access(tags: Mapping[str, str]) -> WayAccess | None:
    """Direction rules for a way, or ``None`` when it is not drivable by buses.

    ``oneway=yes|-1``, ``junction=roundabout|circular`` and motorways restrict direction.
    ``oneway:bus=no``, ``oneway:psv=no`` and ``busway=opposite_lane|opposite_track`` re-open the
    restricted direction; those arcs carry ``contraflow=True`` so the report can count them.
    """
    highway = tags.get("highway")
    if highway not in _DRIVABLE or tags.get("area") == "yes":
        return None
    if tags.get("bus") == "no" or tags.get("psv") == "no":
        return None
    explicit_bus = (
        tags.get("bus") in _ALLOWED
        or tags.get("psv") in _ALLOWED
        or tags.get("access:bus") in _ALLOWED
    )
    for key in ("access", "vehicle", "motor_vehicle"):
        if tags.get(key) in {"no", "private"} and not explicit_bus:
            return None

    oneway = tags.get("oneway")
    junction = tags.get("junction")
    if oneway in _FORWARD_VALUES:
        direction = "forward"
    elif oneway in _BACKWARD_VALUES:
        direction = "backward"
    elif oneway in _TWO_WAY_VALUES:
        direction = "both"
    elif junction in {"roundabout", "circular"} or highway in {"motorway", "motorway_link"}:
        direction = "forward"
    else:
        direction = "both"
    if direction == "both":
        return WayAccess(forward=True, backward=True)

    exempt = (
        tags.get("oneway:bus") == "no"
        or tags.get("oneway:psv") == "no"
        or tags.get("busway") in _OPPOSITE_BUSWAY
        or tags.get("busway:left") in _OPPOSITE_BUSWAY
        or tags.get("busway:right") in _OPPOSITE_BUSWAY
    )
    if direction == "forward":
        return WayAccess(True, exempt, backward_contraflow=exempt)
    return WayAccess(exempt, True, forward_contraflow=exempt)


class RoadGraph:
    """Directed arcs (one straight segment each) with a spatial index and cached Dijkstra."""

    def __init__(
        self,
        node_ids: np.ndarray,
        node_xy: np.ndarray,
        tail: np.ndarray,
        head: np.ndarray,
        way_id: np.ndarray,
        forward: np.ndarray,
        contraflow: np.ndarray,
        way_access_by_id: dict[int, WayAccess],
        dijkstra_cache_size: int = 50_000,
    ) -> None:
        self.node_ids = node_ids
        self.node_xy = node_xy
        self.tail = tail
        self.head = head
        self.way_id = way_id
        self.forward = forward
        self.contraflow = contraflow
        self.way_access_by_id = way_access_by_id
        delta = node_xy[head] - node_xy[tail]
        self.length = np.hypot(delta[:, 0], delta[:, 1])
        self.out_arcs: list[list[int]] = [[] for _ in range(len(node_ids))]
        self.in_arcs: list[list[int]] = [[] for _ in range(len(node_ids))]
        for arc in range(len(tail)):
            self.out_arcs[int(tail[arc])].append(arc)
            self.in_arcs[int(head[arc])].append(arc)
        # Twin = the arc over the same segment in the opposite direction (same way), or -1.
        by_key = {(int(tail[a]), int(head[a]), int(way_id[a])): a for a in range(len(tail))}
        self.twin = np.array(
            [
                by_key.get((int(head[a]), int(tail[a]), int(way_id[a])), -1)
                for a in range(len(tail))
            ],
            dtype=np.int64,
        )
        coords = (
            np.stack([node_xy[tail], node_xy[head]], axis=1) if len(tail) else np.empty((0, 2, 2))
        )
        self.segments = shapely.linestrings(coords) if len(tail) else np.empty(0, dtype=object)
        self.tree = STRtree(self.segments)
        self._cache: dict[int, tuple[dict[int, float], dict[int, int]]] = {}
        self._cache_size = dijkstra_cache_size
        self._cache_radius = -1.0

    @property
    def arc_count(self) -> int:
        return len(self.tail)

    def arc_point(self, arc: int, offset: float) -> tuple[float, float]:
        a, b = self.node_xy[self.tail[arc]], self.node_xy[self.head[arc]]
        t = 0.0 if self.length[arc] == 0 else min(max(offset / self.length[arc], 0.0), 1.0)
        return float(a[0] + t * (b[0] - a[0])), float(a[1] + t * (b[1] - a[1]))

    def nearest_arcs(
        self, points: np.ndarray, radius: float, k: int
    ) -> list[list[tuple[int, float, float]]]:
        """For each point, up to ``k`` nearest ``(arc, offset_m, distance_m)`` within ``radius``."""
        result: list[list[tuple[int, float, float]]] = [[] for _ in range(len(points))]
        if self.arc_count == 0 or len(points) == 0:
            return result
        pairs = self.tree.query(shapely.points(points), predicate="dwithin", distance=radius)
        idx, arcs = pairs[0], pairs[1]
        if len(idx) == 0:
            return result
        a = self.node_xy[self.tail[arcs]]
        b = self.node_xy[self.head[arcs]]
        ab = b - a
        denom = np.einsum("ij,ij->i", ab, ab)
        p = points[idx]
        raw = np.einsum("ij,ij->i", p - a, ab) / np.where(denom == 0, 1.0, denom)
        t = np.clip(np.where(denom == 0, 0.0, raw), 0.0, 1.0)
        foot = a + ab * t[:, None]
        dist = np.hypot(*(p - foot).T)
        offset = t * self.length[arcs]
        for n in np.lexsort((arcs, dist, idx)):
            bucket = result[int(idx[n])]
            if len(bucket) < k and dist[n] <= radius:
                bucket.append((int(arcs[n]), float(offset[n]), float(dist[n])))
        return result

    def dijkstra(self, source: int, radius: float) -> tuple[dict[int, float], dict[int, int]]:
        """Shortest directed distances from ``source`` within ``radius``: ``(dist, pred_arc)``."""
        if radius != self._cache_radius:
            self._cache.clear()
            self._cache_radius = radius
        hit = self._cache.get(source)
        if hit is not None:
            return hit
        dist: dict[int, float] = {source: 0.0}
        pred: dict[int, int] = {}
        heap: list[tuple[float, int]] = [(0.0, source)]
        done: set[int] = set()
        while heap:
            d, node = heapq.heappop(heap)
            if node in done:
                continue
            done.add(node)
            for arc in self.out_arcs[node]:
                nd = d + float(self.length[arc])
                nxt = int(self.head[arc])
                if nd <= radius and nd < dist.get(nxt, float("inf")):
                    dist[nxt] = nd
                    pred[nxt] = arc
                    heapq.heappush(heap, (nd, nxt))
        if len(self._cache) >= self._cache_size:
            self._cache.pop(next(iter(self._cache)))
        self._cache[source] = (dist, pred)
        return dist, pred

    def path_arcs(self, source: int, target: int, radius: float) -> list[int] | None:
        """Arc ids of the shortest directed path ``source -> target`` within ``radius``."""
        if source == target:
            return []
        dist, pred = self.dijkstra(source, radius)
        if target not in dist:
            return None
        arcs: list[int] = []
        node = target
        while node != source:
            arc = pred[node]
            arcs.append(arc)
            node = int(self.tail[arc])
        arcs.reverse()
        return arcs

    def undirected_reachable(self, source: int, targets: Iterable[int], radius: float) -> bool:
        """True when any target is within ``radius`` of ``source`` ignoring arc direction."""
        wanted = set(targets)
        if source in wanted:
            return True
        dist: dict[int, float] = {source: 0.0}
        heap: list[tuple[float, int]] = [(0.0, source)]
        while heap:
            d, node = heapq.heappop(heap)
            if d > dist.get(node, float("inf")):
                continue
            if node in wanted:
                return True
            for arcs, far in ((self.out_arcs[node], self.head), (self.in_arcs[node], self.tail)):
                for arc in arcs:
                    nd = d + float(self.length[arc])
                    nxt = int(far[arc])
                    if nd <= radius and nd < dist.get(nxt, float("inf")):
                        dist[nxt] = nd
                        heapq.heappush(heap, (nd, nxt))
        return False


@dataclass(frozen=True, slots=True)
class GraphBuildStats:
    ways_seen: int
    ways_used: int
    ways_skipped_not_drivable: int
    ways_skipped_no_geometry: int
    ways_outside_corridor: int
    arcs: int
    nodes: int
    contraflow_arcs: int


def metric_transformers() -> tuple[Transformer, Transformer]:
    forward = Transformer.from_crs(WGS84_CRS, METRIC_CRS, always_xy=True)
    inverse = Transformer.from_crs(METRIC_CRS, WGS84_CRS, always_xy=True)
    return forward, inverse


def build_road_graph(
    elements: Sequence[Mapping[str, Any]],
    *,
    corridor: Any | None = None,
    dijkstra_cache_size: int = 50_000,
) -> tuple[RoadGraph, GraphBuildStats]:
    """Builds the directed graph from Overpass ``out geom`` ways (``nodes`` + ``geometry``).

    ``corridor`` is an optional shapely polygon in ``METRIC_CRS``; ways with no vertex inside it
    are dropped, which keeps memory bounded when only a few routes are matched. The cut creates
    artificial dead ends only farther than the corridor margin from every drawn route.
    """
    forward_tx, _ = metric_transformers()
    if corridor is not None:
        shapely.prepare(corridor)

    usable: list[tuple[int, WayAccess, list[int], np.ndarray]] = []
    seen = skipped_class = skipped_geom = outside = 0
    for el in elements:
        if el.get("type") != "way":
            continue
        seen += 1
        access = way_access(el.get("tags") or {})
        if access is None:
            skipped_class += 1
            continue
        nodes, geom = el.get("nodes"), el.get("geometry")
        if (
            not isinstance(nodes, list)
            or not isinstance(geom, list)
            or len(nodes) != len(geom)
            or len(nodes) < 2
            or any(g is None for g in geom)
        ):
            skipped_geom += 1
            continue
        lonlat = np.array([[g["lon"], g["lat"]] for g in geom], dtype=float)
        if not np.isfinite(lonlat).all():
            skipped_geom += 1
            continue
        usable.append((int(el["id"]), access, [int(n) for n in nodes], lonlat))

    if not usable:
        empty = RoadGraph(
            np.empty(0, np.int64),
            np.empty((0, 2)),
            np.empty(0, np.int64),
            np.empty(0, np.int64),
            np.empty(0, np.int64),
            np.empty(0, bool),
            np.empty(0, bool),
            {},
            dijkstra_cache_size,
        )
        return empty, GraphBuildStats(seen, 0, skipped_class, skipped_geom, 0, 0, 0, 0)

    all_lonlat = np.concatenate([u[3] for u in usable])
    x, y = forward_tx.transform(all_lonlat[:, 0], all_lonlat[:, 1])
    all_xy = np.column_stack([x, y])

    node_index: dict[int, int] = {}
    node_xy_list: list[tuple[float, float]] = []
    tails: list[int] = []
    heads: list[int] = []
    ways: list[int] = []
    fwd: list[bool] = []
    contra: list[bool] = []
    access_by_way: dict[int, WayAccess] = {}
    cursor = 0
    used = 0
    for way_id, access, nodes, _lonlat in usable:
        xy = all_xy[cursor : cursor + len(nodes)]
        cursor += len(nodes)
        if corridor is not None and not shapely.contains_xy(corridor, xy[:, 0], xy[:, 1]).any():
            outside += 1
            continue
        used += 1
        access_by_way[way_id] = access
        idx: list[int] = []
        for osm_node, (px, py) in zip(nodes, xy, strict=True):
            i = node_index.get(osm_node)
            if i is None:
                i = len(node_xy_list)
                node_index[osm_node] = i
                node_xy_list.append((float(px), float(py)))
            idx.append(i)
        for a, b in zip(idx, idx[1:], strict=False):
            if a == b:
                continue
            if access.forward:
                tails.append(a), heads.append(b), ways.append(way_id)
                fwd.append(True), contra.append(access.forward_contraflow)
            if access.backward:
                tails.append(b), heads.append(a), ways.append(way_id)
                fwd.append(False), contra.append(access.backward_contraflow)

    node_ids = np.zeros(len(node_xy_list), dtype=np.int64)
    for osm_node, i in node_index.items():
        node_ids[i] = osm_node
    graph = RoadGraph(
        node_ids,
        np.array(node_xy_list, dtype=float).reshape(-1, 2),
        np.array(tails, dtype=np.int64),
        np.array(heads, dtype=np.int64),
        np.array(ways, dtype=np.int64),
        np.array(fwd, dtype=bool),
        np.array(contra, dtype=bool),
        access_by_way,
        dijkstra_cache_size,
    )
    stats = GraphBuildStats(
        ways_seen=seen,
        ways_used=used,
        ways_skipped_not_drivable=skipped_class,
        ways_skipped_no_geometry=skipped_geom,
        ways_outside_corridor=outside,
        arcs=graph.arc_count,
        nodes=len(node_ids),
        contraflow_arcs=int(graph.contraflow.sum()),
    )
    return graph, stats
