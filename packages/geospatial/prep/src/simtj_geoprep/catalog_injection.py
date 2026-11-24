"""Inject transit catalog routes into a network revision as BASE transit routes (DC-48).

Inputs: the ORIGINAL hand-drawn route lines of a transit catalog (``original/routes.geojson``), the
SYNTHETIC stop catalog cut from them, and the network revision's sumolib ``Net``. Output: SUMO
stops (``PtStop`` with a catalog reference), ``BaseTransitRoute`` pieces, and the exclusions and
statistics the preparation records. Nothing here does I/O.

Per catalog route, in travel order (a route whose catalog orientation is ``reversed`` is driven
from the line end to the line start):

1. keep the stops inside the buffered study area;
2. snap each to the nearest bus lane within ``snap_cap_m`` that points the way the drawn line
   points (within ``bearing_tolerance_deg``); with no such lane, the nearest lane at all is used and
   counted as a direction fallback; a stop with no lane in reach is unsnappable;
3. a stop that was left out (outside or unsnappable) is a gap: the route splits there;
4. consecutive stops closer than one stop length on one edge are one stop (the later is dropped);
5. consecutive stops are checked with the runner's own algorithm (``bus_graph``); an unroutable
   pair splits the piece, so a base route can never make the runner fail with
   ``TRANSIT_UNROUTABLE/BASE``;
6. a piece with fewer than 2 stops is dropped, one with more than ``MAX_STOPS_PER_ROUTE`` is cut
   into pieces that share their boundary stop.

Stops, like everything from the catalog, are assumptions (product.md rule 1): the drawn map has
no stop list and no headway.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Final

from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

from .artifacts import PtStop, _stop_position
from .boundary import BoxExtent
from .bus_graph import (
    TRANSIT_STOP_LENGTH_METERS,
    BusGraph,
    runner_stop_span,
    shortest_bus_path,
)
from .projection import Projection
from .transit import MAX_NAME_LENGTH, MAX_STOPS_PER_ROUTE, BaseTransitRoute
from .transit_catalog.stop_catalog import CatalogStop, StopCatalog

CATALOG_ROUTE_ID_PREFIX: Final = "catalog-route-"
MAX_CATALOG_ROUTE_ID_PART: Final = 64  # CATALOG_BASE_ROUTE_ID_PATTERN: id part, at most 64
DEFAULT_SNAP_CAP_METERS: Final = 40.0
DEFAULT_BEARING_TOLERANCE_DEGREES: Final = 60.0
BEARING_WINDOW_METERS: Final = 25.0
MIN_SNAP_LANE_LENGTH_METERS: Final = TRANSIT_STOP_LENGTH_METERS + 1.0
HEADWAY_SOURCE: Final = "CATALOG_DEFAULT"

REASON_UNROUTABLE: Final = "CATALOG_ROUTE_UNROUTABLE"
REASON_TOO_FEW_STOPS: Final = "CATALOG_ROUTE_TOO_FEW_STOPS"
REASON_UNSNAPPABLE: Final = "CATALOG_STOP_UNSNAPPABLE"


@dataclass(frozen=True)
class InjectionParams:
    default_headway_minutes: int
    snap_cap_meters: float = DEFAULT_SNAP_CAP_METERS
    bearing_tolerance_degrees: float = DEFAULT_BEARING_TOLERANCE_DEGREES
    max_stops_per_route: int = MAX_STOPS_PER_ROUTE


@dataclass(frozen=True)
class OriginalRoute:
    catalog_route_id: str
    name: str | None
    operator: str | None
    mode: str | None
    orientation: str
    coordinates: tuple[tuple[float, float], ...]  # WGS84 [lon, lat]


@dataclass
class InjectionStats:
    routes_in_catalog: int = 0
    routes_crossing: int = 0  # at least one stop inside the study area
    stops_in_extent: int = 0
    stops_snapped: int = 0
    stops_unsnappable: int = 0
    direction_fallbacks: int = 0
    stops_deduplicated: int = 0
    pairs_checked: int = 0
    pairs_unroutable: int = 0
    pieces_kept: int = 0
    pieces_dropped_too_few_stops: int = 0
    routes_with_pieces: int = 0
    routes_excluded: int = 0
    detour_ratios: list[float] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        ratios = sorted(self.detour_ratios)
        out = {k: v for k, v in self.__dict__.items() if k != "detour_ratios"}
        out["detourRatioMedian"] = round(ratios[len(ratios) // 2], 3) if ratios else None
        out["detourRatioMax"] = round(ratios[-1], 3) if ratios else None
        out["detourRatioOver3"] = sum(1 for r in ratios if r > 3.0)
        return out


@dataclass(frozen=True)
class InjectionResult:
    stops: tuple[PtStop, ...]  # sorted by stop id
    routes: tuple[BaseTransitRoute, ...]  # sorted by route id
    headway_sources: tuple[tuple[str, str], ...]  # sorted by route id
    excluded: tuple[tuple[str, str], ...]  # (catalogRouteId, reason), sorted
    stats: InjectionStats
    pieces: tuple[tuple[str, str, int], ...] = ()  # (routeId, catalogRouteId, piece number)


def parse_original_routes(document: Mapping[str, Any]) -> dict[str, OriginalRoute]:
    """The ``original/routes.geojson`` features by ``catalogRouteId``."""
    routes: dict[str, OriginalRoute] = {}
    for feature in document["features"]:
        p = feature["properties"]
        routes[p["catalogRouteId"]] = OriginalRoute(
            catalog_route_id=p["catalogRouteId"],
            name=p.get("name"),
            operator=p.get("operator"),
            mode=p.get("mode"),
            orientation=p.get("orientation") or "as_drawn",
            coordinates=tuple(
                (float(c[0]), float(c[1])) for c in feature["geometry"]["coordinates"]
            ),
        )
    return routes


def route_display_name(operator: str | None, name: str | None, piece: int | None) -> str | None:
    """``<operator> · <route name>``, cut to ``MAX_NAME_LENGTH``; a multi-piece route adds
    `` · tramo n`` (kept whole). ``None`` when the route has neither."""
    parts = [p.strip() for p in (operator, name) if p and p.strip()]
    if not parts:
        return None
    suffix = f" · tramo {piece}" if piece is not None else ""
    base = " · ".join(parts)[: MAX_NAME_LENGTH - len(suffix)].rstrip()
    return (base + suffix) or None


def piece_route_id(catalog_route_id: str, piece: int | None) -> str:
    """``catalog-route-<catalogRouteId>``, plus ``-p<n>`` for a piece of a split route. The id
    part stays within the 64 characters of ``CATALOG_BASE_ROUTE_ID_PATTERN``."""
    suffix = "" if piece is None else f"-p{piece}"
    id_part = catalog_route_id[: MAX_CATALOG_ROUTE_ID_PART - len(suffix)]
    return f"{CATALOG_ROUTE_ID_PREFIX}{id_part}{suffix}"


# ---------------------------------------------------------------------------
# Snapping
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class _Snap:
    edge_id: str
    lane_id: str
    position: float
    fallback: bool


def _bearing(dx: float, dy: float) -> float:
    return math.atan2(dx, dy)  # clockwise from north, radians


def _angle_between(a: float, b: float) -> float:
    d = abs(a - b) % (2 * math.pi)
    return min(d, 2 * math.pi - d)


class _LaneIndex:
    """First bus lane of every bus edge, in SUMO local coordinates (what ``place_stops`` uses)."""

    def __init__(self, net: Any) -> None:
        self._lanes: list[Any] = []
        self._lines: list[LineString] = []
        for edge in sorted(net.getEdges(withInternal=False), key=lambda e: e.getID()):
            lane = next((ln for ln in edge.getLanes() if ln.allows("bus")), None)
            if lane is None or lane.getLength() < MIN_SNAP_LANE_LENGTH_METERS:
                continue
            shape = [(float(x), float(y)) for x, y, *_ in lane.getShape()]
            if len(shape) < 2:
                continue
            self._lanes.append(lane)
            self._lines.append(LineString(shape))
        self._tree = STRtree(self._lines) if self._lines else None

    def snap(
        self, x: float, y: float, line_bearing: float | None, cap: float, tolerance_rad: float
    ) -> _Snap | None:
        if self._tree is None:
            return None
        point = Point(x, y)
        best_match: tuple[float, str, int] | None = None
        best_any: tuple[float, str, int] | None = None
        for index in self._tree.query(point.buffer(cap)):
            line = self._lines[int(index)]
            distance = line.distance(point)
            if distance > cap:
                continue
            lane = self._lanes[int(index)]
            key = (distance, lane.getEdge().getID(), int(index))
            if best_any is None or key < best_any:
                best_any = key
            if line_bearing is None:
                continue
            s = line.project(point)
            a = line.interpolate(max(0.0, s - 5.0))
            b = line.interpolate(min(line.length, s + 5.0))
            if (a.x, a.y) == (b.x, b.y):
                continue
            if _angle_between(_bearing(b.x - a.x, b.y - a.y), line_bearing) <= tolerance_rad and (
                best_match is None or key < best_match
            ):
                best_match = key
        chosen = best_match or best_any
        if chosen is None:
            return None
        lane = self._lanes[chosen[2]]
        position, _ = lane.getClosestLanePosAndDist((x, y))
        margin = TRANSIT_STOP_LENGTH_METERS / 2 + 0.1
        position = max(margin, min(lane.getLength() - margin, position))
        return _Snap(lane.getEdge().getID(), lane.getID(), position, best_match is None)


# ---------------------------------------------------------------------------
# Injection
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class _Placed:
    stop: PtStop
    span_start: float  # the start_pos the runner computes after re-snapping the emitted point
    length: float
    xy: tuple[float, float]  # the emitted point in SUMO local coordinates


def _line_bearing(line: LineString, distance: float, reversed_route: bool) -> float | None:
    a = line.interpolate(max(0.0, distance - BEARING_WINDOW_METERS))
    b = line.interpolate(min(line.length, distance + BEARING_WINDOW_METERS))
    if (a.x, a.y) == (b.x, b.y):
        return None
    angle = _bearing(b.x - a.x, b.y - a.y)
    return angle + math.pi if reversed_route else angle


def inject_catalog_routes(
    net: Any,
    projection: Projection,
    extent: BoxExtent,
    original_routes: Mapping[str, OriginalRoute],
    stop_catalog: StopCatalog,
    params: InjectionParams,
) -> InjectionResult:
    graph = BusGraph.from_sumolib(net)
    lane_index = _LaneIndex(net)
    tolerance = math.radians(params.bearing_tolerance_degrees)
    stats = InjectionStats(routes_in_catalog=len(original_routes))
    stops_by_id: dict[str, PtStop] = {}
    routes: list[BaseTransitRoute] = []
    pieces: list[tuple[str, str, int]] = []
    excluded: list[tuple[str, str]] = []

    def inside(stop: CatalogStop) -> bool:
        return extent.west <= stop.lon <= extent.east and extent.south <= stop.lat <= extent.north

    def place(stop: CatalogStop, line: LineString, reversed_route: bool) -> _Placed | None:
        x, y = projection.to_local(stop.lon, stop.lat)
        bearing = _line_bearing(line, stop.distance_along_meters, reversed_route)
        snap = lane_index.snap(x, y, bearing, params.snap_cap_meters, tolerance)
        if snap is None:
            return None
        if snap.fallback:
            stats.direction_fallbacks += 1
        pt = PtStop(
            stop.stop_id,
            snap.lane_id,
            snap.edge_id,
            snap.position,
            snap.position,
            stop_catalog.version,
        )
        # Re-snap the point build_roads will emit, the way the runner's place_stops does.
        lon, lat = _stop_position(net, pt, projection)
        lane = net.getLane(snap.lane_id)
        position, _ = lane.getClosestLanePosAndDist(projection.to_local(lon, lat))
        start, _end = runner_stop_span(position, lane.getLength())
        return _Placed(pt, start, lane.getLength(), projection.to_local(lon, lat))

    for catalog_route_id in sorted(original_routes):
        route = original_routes[catalog_route_id]
        stops = stop_catalog.stops_by_route.get(catalog_route_id, ())
        if not stops:
            continue
        reverse = route.orientation == "reversed"
        ordered = list(reversed(stops)) if reverse else list(stops)
        line = LineString([projection.to_local(lon, lat) for lon, lat in route.coordinates])

        in_extent = [inside(s) for s in ordered]
        n_in = sum(in_extent)
        if n_in == 0:
            continue
        stats.routes_crossing += 1
        stats.stops_in_extent += n_in

        # Steps 1 to 3: a run is a maximal sequence of consecutive snapped stops.
        runs: list[list[_Placed]] = []
        current: list[_Placed] = []
        snapped = 0
        for stop, keep in zip(ordered, in_extent, strict=True):
            placed = place(stop, line, reverse) if keep else None
            if keep and placed is None:
                stats.stops_unsnappable += 1
            if placed is None:
                if current:
                    runs.append(current)
                current = []
                continue
            snapped += 1
            current.append(placed)
        if current:
            runs.append(current)
        stats.stops_snapped += snapped

        # Steps 4 and 5: de-duplicate, then split where the runner would not find a path.
        kept_pieces: list[list[_Placed]] = []
        for run in runs:
            deduped: list[_Placed] = []
            for placed in run:
                if (
                    deduped
                    and deduped[-1].stop.edge_id == placed.stop.edge_id
                    and placed.stop.start_pos
                    < deduped[-1].stop.start_pos + TRANSIT_STOP_LENGTH_METERS
                ):
                    stats.stops_deduplicated += 1
                    continue
                deduped.append(placed)
            piece: list[_Placed] = []
            for placed in deduped:
                if piece:
                    previous = piece[-1]
                    stats.pairs_checked += 1
                    path = shortest_bus_path(
                        graph,
                        previous.stop.edge_id,
                        placed.stop.edge_id,
                        previous.span_start,
                        placed.span_start,
                    )
                    if path is None:
                        stats.pairs_unroutable += 1
                        kept_pieces.append(piece)
                        piece = []
                    else:
                        straight = max(1.0, math.dist(previous.xy, placed.xy))
                        stats.detour_ratios.append(graph.path_length(path) / straight)
                piece.append(placed)
            if piece:
                kept_pieces.append(piece)

        # Step 6: too few stops are dropped, too many are cut (sharing the boundary stop).
        final: list[list[_Placed]] = []
        longest_run = max((len(r) for r in runs), default=0)
        for piece in kept_pieces:
            if len(piece) < 2:
                stats.pieces_dropped_too_few_stops += 1
                continue
            start = 0
            while len(piece) - start > params.max_stops_per_route:
                final.append(piece[start : start + params.max_stops_per_route])
                start += params.max_stops_per_route - 1
            final.append(piece[start:])
        if not final:
            stats.routes_excluded += 1
            if n_in < 2:
                excluded.append((catalog_route_id, REASON_TOO_FEW_STOPS))
            elif longest_run < 2:
                excluded.append((catalog_route_id, REASON_UNSNAPPABLE))
            else:
                excluded.append((catalog_route_id, REASON_UNROUTABLE))
            continue
        stats.routes_with_pieces += 1
        multi = len(final) > 1
        for number, piece in enumerate(final, start=1):
            suffix = number if multi else None
            route_id = piece_route_id(catalog_route_id, suffix)
            for placed in piece:
                stops_by_id[placed.stop.stop_id] = placed.stop
            routes.append(
                BaseTransitRoute(
                    route_id=route_id,
                    name=route_display_name(route.operator, route.name, suffix),
                    stop_ids=tuple(p.stop.stop_id for p in piece),
                    headway_minutes=params.default_headway_minutes,
                )
            )
            pieces.append((route_id, catalog_route_id, number))
            stats.pieces_kept += 1

    routes.sort(key=lambda r: r.route_id)
    return InjectionResult(
        stops=tuple(stops_by_id[k] for k in sorted(stops_by_id)),
        routes=tuple(routes),
        headway_sources=tuple((r.route_id, HEADWAY_SOURCE) for r in routes),
        excluded=tuple(sorted(excluded)),
        stats=stats,
        pieces=tuple(sorted(pieces)),
    )
