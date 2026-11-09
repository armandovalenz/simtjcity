"""Routability_Checker: accounting and graph (design "Routability_Checker").

A requested trip is routed iff a vehicle with its ID follows a route that starts at the trip's
``from`` edge, ends at its ``to`` edge, uses only edges that allow the class and only links that
allow the class. Everything else is unroutable, so requested = routed + unroutable in total and
per class (requirements 4.1, 14.2 to 14.4). ``check_route_file`` is added by task 13.3.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from xml.etree import ElementTree as ET  # noqa: S405 - only for the ParseError type
from xml.parsers import expat  # noqa: S408 - only for the ExpatError type

import sumolib
from simtj_contracts import VEHICLE_CLASSES

from simtj_demand.canonical_xml import parse_xml
from simtj_demand.errors import BuilderError

# Vehicle_Class values are SUMO vClass names (VTYPE_DEFAULTS[c]["vClass"] == c for every class).
VehicleClass = str


@dataclass(frozen=True)
class NetGraph:
    """Permissions of a network, keyed by edge and by link, as SUMO vClass names."""

    edge_classes: Mapping[str, frozenset[str]]  # edgeId -> vClasses allowed by at least one lane
    links: Mapping[tuple[str, str], frozenset[str]]  # (from, to) -> vClasses allowed on both lanes


def load_net_graph(net_path: Path) -> NetGraph:
    """Read ``net_path`` with sumolib. Any read failure raises ``NETWORK_PARSE_FAILED`` (9.6).

    A file that parses but holds no edge is not a network and fails the same way, so an unreadable
    network can never look like a network with zero unroutable trips.
    """
    try:
        net = sumolib.net.readNet(str(net_path), withInternal=False, withPrograms=False)
        edge_classes: dict[str, frozenset[str]] = {}
        links: dict[tuple[str, str], set[str]] = {}
        for edge in net.getEdges(withInternal=False):
            allowed: set[str] = set()
            for lane in edge.getLanes():
                allowed |= set(lane.getPermissions())
            edge_classes[edge.getID()] = frozenset(allowed)
        for edge in net.getEdges(withInternal=False):
            for connections in edge.getOutgoing().values():
                for connection in connections:
                    from_lane = connection.getFromLane()
                    to_lane = connection.getToLane()
                    key = (from_lane.getEdge().getID(), to_lane.getEdge().getID())
                    shared = set(from_lane.getPermissions()) & set(to_lane.getPermissions())
                    links.setdefault(key, set()).update(shared)
    except Exception as exc:  # noqa: BLE001 - any parser failure is the same catalogue error
        raise BuilderError("NETWORK_PARSE_FAILED") from exc
    if not edge_classes:
        raise BuilderError("NETWORK_PARSE_FAILED")
    return NetGraph(
        edge_classes=edge_classes,
        links={key: frozenset(value) for key, value in links.items()},
    )


@dataclass(frozen=True)
class TripRef:
    trip_id: str
    vehicle_class: VehicleClass
    from_edge: str
    to_edge: str


@dataclass(frozen=True)
class RoutedVehicle:
    vehicle_id: str
    vehicle_class: VehicleClass
    edges: tuple[str, ...]


@dataclass(frozen=True)
class ClassCounts:
    requested_trips: int
    routed_trips: int
    unroutable_trips: int


@dataclass(frozen=True)
class RoutabilityReport:
    requested_trips: int
    routed_trips: int
    unroutable_trips: int
    by_vehicle_class: Mapping[VehicleClass, ClassCounts]  # all eight class keys
    unroutable_trip_ids: tuple[str, ...]  # sorted, complete, never capped


def _has_valid_route(trip: TripRef, vehicle: RoutedVehicle, graph: NetGraph) -> bool:
    if vehicle.vehicle_class != trip.vehicle_class:
        return False
    edges = vehicle.edges
    if not edges or edges[0] != trip.from_edge or edges[-1] != trip.to_edge:
        return False
    vclass = trip.vehicle_class
    if any(vclass not in graph.edge_classes.get(edge, frozenset()) for edge in edges):
        return False
    return all(
        vclass in graph.links.get(pair, frozenset()) for pair in zip(edges, edges[1:], strict=False)
    )


def check_routability(
    requested: Sequence[TripRef], routed: Sequence[RoutedVehicle], graph: NetGraph
) -> RoutabilityReport:
    """Count every requested trip as routed or unroutable (4.1, 14.4).

    Vehicles whose ID was never requested are ignored: they are not trips of this build.
    """
    vehicles_by_id: dict[str, list[RoutedVehicle]] = {}
    for vehicle in routed:
        vehicles_by_id.setdefault(vehicle.vehicle_id, []).append(vehicle)

    requested_by_class = dict.fromkeys(VEHICLE_CLASSES, 0)
    unroutable_by_class = dict.fromkeys(VEHICLE_CLASSES, 0)
    unroutable_ids: list[str] = []
    for trip in requested:
        requested_by_class[trip.vehicle_class] += 1
        candidates = vehicles_by_id.get(trip.trip_id, ())
        if not any(_has_valid_route(trip, vehicle, graph) for vehicle in candidates):
            unroutable_by_class[trip.vehicle_class] += 1
            unroutable_ids.append(trip.trip_id)

    by_class = {
        vehicle_class: ClassCounts(
            requested_trips=requested_by_class[vehicle_class],
            routed_trips=requested_by_class[vehicle_class] - unroutable_by_class[vehicle_class],
            unroutable_trips=unroutable_by_class[vehicle_class],
        )
        for vehicle_class in VEHICLE_CLASSES
    }
    total_unroutable = len(unroutable_ids)
    return RoutabilityReport(
        requested_trips=len(requested),
        routed_trips=len(requested) - total_unroutable,
        unroutable_trips=total_unroutable,
        by_vehicle_class=by_class,
        unroutable_trip_ids=tuple(sorted(unroutable_ids)),
    )


def check_route_file(route_xml: bytes, net_path: Path) -> RoutabilityReport:
    """Public API for simulation-lifecycle (9.4, 9.5, 9.6).

    Requested = the vehicles in the file; each is requested from the first to the last edge of its
    route and must be a valid route on ``net_path`` for its ``type`` (the Vehicle_Class). This holds
    no store, bucket or manifest handle and only reads the given bytes and network, so it cannot
    modify a demand revision (9.4). An unparsable network raises ``NETWORK_PARSE_FAILED`` (9.6); an
    unparsable route file or a vehicle ``type`` that is not a Vehicle_Class raises
    ``VALIDATION_ERROR``.
    """
    graph = load_net_graph(net_path)
    try:
        root = parse_xml(route_xml)
    except (ET.ParseError, ValueError, expat.ExpatError) as exc:
        raise BuilderError("VALIDATION_ERROR") from exc
    requested: list[TripRef] = []
    routed: list[RoutedVehicle] = []
    for vehicle in root:
        if vehicle.tag != "vehicle":
            continue
        vehicle_id = vehicle.attrib.get("id")
        vehicle_class = vehicle.attrib.get("type", "")
        if not vehicle_id or vehicle_class not in VEHICLE_CLASSES:
            raise BuilderError("VALIDATION_ERROR")
        route = vehicle.find("route")
        edges = tuple(route.attrib.get("edges", "").split()) if route is not None else ()
        requested.append(
            TripRef(
                vehicle_id, vehicle_class, edges[0] if edges else "", edges[-1] if edges else ""
            )
        )
        routed.append(RoutedVehicle(vehicle_id, vehicle_class, edges))
    return check_routability(requested, routed, graph)
