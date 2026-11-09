"""Transit: base routes, the Effective_Transit_Route_Set, stops, bus paths and files
(design "Base transit routes" and "Transit", requirements 3.3, 3.4, 3.9, 3.17, 3.21 to 3.25).

The runner declares no route type of its own: ``BaseTransitRoute`` is the Pydantic mirror of the
geospatial schema in ``simtj_geoprep.roads_model``.
"""

from __future__ import annotations

import heapq
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final, Protocol

from pydantic import ValidationError
from simtj_contracts._generated.constants import TRANSIT_BUS_LENGTH_METERS
from simtj_geoprep.roads_model import BaseTransitRoute, StopFeature

from simtj_runner.errors import validation_failure
from simtj_runner.messages import SUMO_ID_RE
from simtj_runner.patch.plain import Elem, write_xml_file

if TYPE_CHECKING:  # pragma: no cover - typing only
    from simtj_runner.projection import SumoProjection

TRANSIT_DWELL_SECONDS: Final[int] = 20
TRANSIT_STOP_LENGTH_METERS: Final[float] = 15.0
TRANSIT_BUS_VTYPE: Final[str] = "simtj_bus"
MIN_STOP_LENGTH_METERS: Final[float] = 0.1


# --- base routes (3.23, 3.24) -------------------------------------------------------------


def parse_base_routes(roads_json: Mapping[str, object]) -> list[BaseTransitRoute]:
    """Read the raw ``transitRoutes`` member of ``roads.geojson``.

    Absent gives ``[]`` (3.23). A member that is not a list gives ``BASE_ROUTE_INVALID`` with no
    index. Each entry is validated alone, so the failure names the zero-based entry index and,
    when the entry has a valid SUMO-ID ``routeId``, that ID (3.24). A repeated ``routeId`` gives
    ``BASE_ROUTE_DUPLICATE`` naming it and the second entry's index. Both exit 3.
    """
    if "transitRoutes" not in roads_json:
        return []
    raw = roads_json["transitRoutes"]
    if not isinstance(raw, list):
        raise validation_failure("BASE_ROUTE_INVALID/NO_INDEX")
    routes: list[BaseTransitRoute] = []
    seen: set[str] = set()
    for index, entry in enumerate(raw):
        try:
            route = BaseTransitRoute.model_validate(entry)
        except ValidationError:
            route_id = entry.get("routeId") if isinstance(entry, dict) else None
            if isinstance(route_id, str) and SUMO_ID_RE.fullmatch(route_id):
                raise validation_failure(
                    "BASE_ROUTE_INVALID", routeId=route_id, index=index
                ) from None
            raise validation_failure("BASE_ROUTE_INVALID/NO_ID", index=index) from None
        if route.route_id in seen:
            raise validation_failure("BASE_ROUTE_DUPLICATE", routeId=route.route_id, index=index)
        seen.add(route.route_id)
        routes.append(route)
    return routes


# --- Effective_Transit_Route_Set (3.22, 3.25) ---------------------------------------------


@dataclass(frozen=True)
class EffectiveRoute:
    route_id: str
    stop_ids: tuple[str, ...]
    headway_minutes: int
    op_id: str | None  # None for an unchanged base route


def effective_routes(base: Sequence[BaseTransitRoute], ops: Iterable[Any]) -> list[EffectiveRoute]:
    """Base routes, then each ``UPSERT_TRANSIT_ROUTE`` adds or replaces by ``routeId`` (its
    ``opId`` recorded), then each ``REMOVE_TRANSIT_ROUTE`` deletes by ``routeId``; sorted by
    ``routeId``. RF-02 allows one operation per ``routeId``, so operation order inside a step
    cannot change the result."""
    ops = list(ops)
    routes: dict[str, EffectiveRoute] = {
        route.route_id: EffectiveRoute(
            route.route_id, tuple(route.stop_ids), route.headway_minutes, None
        )
        for route in base
    }
    for op in ops:
        if op.type == "UPSERT_TRANSIT_ROUTE":
            routes[op.route_id] = EffectiveRoute(
                op.route_id, tuple(op.stop_ids), op.headway_minutes, op.op_id
            )
    for op in ops:
        if op.type == "REMOVE_TRANSIT_ROUTE":
            routes.pop(op.route_id, None)
    return [routes[route_id] for route_id in sorted(routes)]


# --- stops (SL-6) -------------------------------------------------------------------------


@dataclass(frozen=True)
class BusStop:
    stop_id: str
    edge_id: str
    lane_id: str
    start_pos: float
    end_pos: float


class _Lane(Protocol):
    def getID(self) -> str: ...  # noqa: N802 - sumolib's API
    def getLength(self) -> float: ...  # noqa: N802
    def allows(self, vclass: str) -> bool: ...
    def getClosestLanePosAndDist(self, point: tuple[float, float]) -> tuple[float, float]: ...  # noqa: N802


def place_stops(
    stops: Mapping[str, StopFeature],
    wanted: Iterable[str],
    net: Any,
    projection: SumoProjection,
) -> dict[str, BusStop]:
    """Place each wanted stop on the first bus-permitting lane of its ``edgeId`` (SL-6).

    The stop point is projected to SUMO coordinates and snapped onto that lane with sumolib's
    ``getClosestLanePosAndDist``. The stop occupies ``TRANSIT_STOP_LENGTH_METERS`` centred
    there and clipped to the lane. A stop that is unknown, on a removed edge, or on an edge
    without a bus lane exits 3 with ``STOP_UNPLACEABLE`` (``UNKNOWN_REFERENCE``).
    """
    placed: dict[str, BusStop] = {}
    for stop_id in sorted(set(wanted)):
        feature = stops.get(stop_id)
        if feature is None:
            raise validation_failure("STOP_UNPLACEABLE", stopId=stop_id, ids=[stop_id])
        edge_id = feature.properties.edge_id
        if not net.hasEdge(edge_id):
            raise validation_failure("STOP_UNPLACEABLE", stopId=stop_id, ids=[stop_id])
        lanes: list[_Lane] = [
            lane for lane in net.getEdge(edge_id).getLanes() if lane.allows("bus")
        ]
        if not lanes:
            raise validation_failure("STOP_UNPLACEABLE", stopId=stop_id, ids=[stop_id])
        lane = lanes[0]
        lon, lat = feature.geometry.coordinates
        position, _distance = lane.getClosestLanePosAndDist(projection.to_sumo(lon, lat))
        length = lane.getLength()
        half = TRANSIT_STOP_LENGTH_METERS / 2
        start, end = max(0.0, position - half), min(length, position + half)
        if end - start < MIN_STOP_LENGTH_METERS:
            raise validation_failure("STOP_UNPLACEABLE", stopId=stop_id, ids=[stop_id])
        placed[stop_id] = BusStop(stop_id, edge_id, lane.getID(), start, end)
    return placed


# --- bus graph and paths (3.9) -------------------------------------------------------------


@dataclass(frozen=True)
class BusGraph:
    """Edges that allow buses, with their length, and the bus-permitting connections."""

    lengths: Mapping[str, float]
    successors: Mapping[str, tuple[str, ...]]

    @classmethod
    def from_sumolib(cls, net: Any) -> BusGraph:
        """Read a sumolib ``Net`` (internal edges excluded)."""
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


def shortest_bus_path(
    graph: BusGraph, from_edge: str, to_edge: str, from_pos: float, to_pos: float
) -> tuple[str, ...] | None:
    """Dijkstra on edge length over bus-permitting connections; ties are broken by edge ID, so
    the result is deterministic. ``None`` when no path exists.

    When both stops are on one edge and ``to_pos >= from_pos`` the path is that edge; otherwise
    the path must leave the edge and come back to it.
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


# --- files (3.3, 3.4, 3.17, 3.22) ----------------------------------------------------------


@dataclass(frozen=True)
class TransitFiles:
    """``None`` for both when the Effective_Transit_Route_Set is empty."""

    add_xml: bytes | None
    rou_xml: bytes | None


def _number(value: float) -> str:
    return f"{value:.2f}"


def transit_files(
    routes: Sequence[EffectiveRoute],
    stops: Mapping[str, BusStop],
    graph: BusGraph,
    duration_seconds: int,
) -> TransitFiles:
    """``transit.add.xml`` (the ``simtj_bus`` vType and the bus stops) and ``transit.rou.xml``
    (one ``route`` and one ``flow`` per effective route).

    Consecutive stops are joined with ``shortest_bus_path``. A pair without a path exits 3 with
    ``TRANSIT_UNROUTABLE`` naming the route and, when an operation set it, the ``opId``.
    ``simtj_bus`` is the only vType with vClass ``bus``; its only users are these flows (3.17).
    """
    if not routes:
        return TransitFiles(None, None)
    used: dict[str, BusStop] = {}
    elements: list[Elem] = []
    for route in sorted(routes, key=lambda r: r.route_id):
        path: list[str] = []
        for first_id, second_id in zip(route.stop_ids, route.stop_ids[1:], strict=False):
            first, second = stops[first_id], stops[second_id]
            segment = shortest_bus_path(
                graph, first.edge_id, second.edge_id, first.start_pos, second.start_pos
            )
            if segment is None:
                values = {"routeId": route.route_id, "fromStopId": first_id, "toStopId": second_id}
                if route.op_id is not None:
                    raise validation_failure(
                        "TRANSIT_UNROUTABLE", opId=route.op_id, ids=[first_id, second_id], **values
                    )
                raise validation_failure(
                    "TRANSIT_UNROUTABLE/BASE", ids=[first_id, second_id], **values
                )
            path.extend(segment if not path else segment[1:])
        for stop_id in route.stop_ids:
            used[stop_id] = stops[stop_id]
        route_name = f"transit_{route.route_id}"
        elements.append(
            Elem(
                "route",
                (("id", route_name), ("edges", " ".join(path))),
                tuple(
                    Elem(
                        "stop",
                        (("busStop", stop_id), ("duration", str(TRANSIT_DWELL_SECONDS))),
                    )
                    for stop_id in route.stop_ids
                ),
            )
        )
        elements.append(
            Elem(
                "flow",
                (
                    ("id", route_name),
                    ("type", TRANSIT_BUS_VTYPE),
                    ("route", route_name),
                    ("begin", "0"),
                    ("end", str(duration_seconds)),
                    ("period", str(route.headway_minutes * 60)),
                    ("departLane", "best"),
                    ("departSpeed", "max"),
                ),
            )
        )
    additional: list[Elem] = [
        Elem(
            "vType",
            (
                ("id", TRANSIT_BUS_VTYPE),
                ("vClass", "bus"),
                ("length", _number(float(TRANSIT_BUS_LENGTH_METERS))),
            ),
        )
    ]
    for stop_id in sorted(used):
        stop = used[stop_id]
        additional.append(
            Elem(
                "busStop",
                (
                    ("id", stop.stop_id),
                    ("lane", stop.lane_id),
                    ("startPos", _number(stop.start_pos)),
                    ("endPos", _number(stop.end_pos)),
                ),
            )
        )
    return TransitFiles(
        write_xml_file("additional", additional), write_xml_file("routes", elements)
    )


def stop_ids_of(routes: Iterable[EffectiveRoute]) -> set[str]:
    """Every stop the effective routes use; the stops to place."""
    return {stop_id for route in routes for stop_id in route.stop_ids}
