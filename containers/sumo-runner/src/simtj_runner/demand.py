"""Demand checks, trips and routability for the runner (design "Rerouting and routability",
tasks 15.1 to 15.3).

The demand objects are only read (requirement 3.10). Everything here is pure: bytes and plain
values in, bytes and values out. Counting a requested trip as routed or unroutable on a network
is ``simtj_demand.routability.check_route_file``; this module composes its two reports.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from fractions import Fraction
from typing import Final
from xml.etree.ElementTree import Element

from simtj_contracts import VEHICLE_CLASSES
from simtj_demand.canonical_xml import canonical_xml, parse_xml
from simtj_demand.routability import ClassCounts, RoutabilityReport

from simtj_runner.errors import validation_failure
from simtj_runner.messages import SUMO_ID_RE

BUS: Final[str] = "bus"
_VEHICLE_TAGS: Final[frozenset[str]] = frozenset({"vehicle", "trip", "flow"})
_FALLBACK_ID: Final[str] = "invalid-id"


def _safe_id(value: object) -> str:
    """A message placeholder must be a SUMO ID; anything else is replaced, never echoed."""
    return value if isinstance(value, str) and SUMO_ID_RE.fullmatch(value) else _FALLBACK_ID


def _parse(raw: bytes) -> Element:
    try:
        return parse_xml(raw)
    except ValueError:
        raise validation_failure("DEMAND_XML_INVALID") from None


def check_demand_files(vtypes_xml: bytes, routes_xml: bytes) -> None:
    """Reject a demand file set that could put a bus in the demand (3.18).

    A vType with vClass ``bus`` gives ``DEMAND_BUS_VTYPE``; a vType ID outside
    ``VEHICLE_CLASSES``, or a vehicle whose ``type`` is not a Vehicle_Class, gives
    ``DEMAND_UNKNOWN_VTYPE``. Each failure exits 3 and names the vType or vehicle ID.
    """
    for vtype in _parse(vtypes_xml).iter("vType"):
        vtype_id = _safe_id(vtype.attrib.get("id"))
        if vtype.attrib.get("vClass") == BUS:
            raise validation_failure("DEMAND_BUS_VTYPE", vtypeId=vtype_id, ids=[vtype_id])
        if vtype.attrib.get("id") not in VEHICLE_CLASSES:
            raise validation_failure("DEMAND_UNKNOWN_VTYPE", vtypeId=vtype_id, ids=[vtype_id])
    for vehicle in _parse(routes_xml).iter():
        if vehicle.tag not in _VEHICLE_TAGS:
            continue
        if vehicle.attrib.get("type") not in VEHICLE_CLASSES:
            vehicle_id = _safe_id(vehicle.attrib.get("id"))
            raise validation_failure(
                "DEMAND_UNKNOWN_VTYPE/VEHICLE", vehicleId=vehicle_id, ids=[vehicle_id]
            )


def routes_to_trips(routes_xml: bytes) -> bytes:
    """Each demand vehicle back to a trip: the same ID, type, departure, ``departLane`` and
    ``departSpeed``, from the first to the last edge of its route. Canonical XML.

    A vehicle without route edges has no trip: it stays in the requested count and ends up
    unroutable. Baseline and candidate take this same path (3.14).
    """
    root = Element("routes")
    for vehicle in _parse(routes_xml):
        if vehicle.tag != "vehicle":
            continue
        route = vehicle.find("route")
        edges = (route.attrib.get("edges", "") if route is not None else "").split()
        if not edges:
            continue
        trip = Element("trip")
        for name in ("id", "type", "depart", "departLane", "departSpeed"):
            if name in vehicle.attrib:
                trip.set(name, vehicle.attrib[name])
        trip.set("from", edges[0])
        trip.set("to", edges[-1])
        root.append(trip)
    return canonical_xml(root)


def shift_departures(routes_xml: bytes, offset_seconds: int) -> bytes:
    """Subtract ``offset_seconds`` from the ``depart`` of every vehicle (canonical XML).

    The demand revision stores departures in the clock of its Time_Profile (the fixture window is
    07:00 to 08:00, so its vehicles depart from 25,200 s). SUMO runs from ``begin`` 0 to
    ``durationSeconds`` (10.1), so the runner re-bases the departures onto the run clock in its
    run-local derived file. The demand revision itself is never modified (3.10). An offset of 0
    changes nothing. A vehicle departing before the window start exits 3.
    """
    if offset_seconds < 0:
        raise ValueError("offset must not be negative")
    root = _parse(routes_xml)
    if offset_seconds:
        for vehicle in root:
            if vehicle.tag not in _VEHICLE_TAGS or "depart" not in vehicle.attrib:
                continue
            try:
                depart = Decimal(vehicle.attrib["depart"])
            except InvalidOperation:
                continue  # "triggered" and similar: nothing to re-base
            shifted = depart - offset_seconds
            if shifted < 0:
                vehicle_id = _safe_id(vehicle.attrib.get("id"))
                raise validation_failure(
                    "DEMAND_DEPART_OUTSIDE_WINDOW", vehicleId=vehicle_id, ids=[vehicle_id]
                )
            vehicle.set("depart", f"{shifted:.2f}")
    return canonical_xml(root)


def drop_vehicles(routes_xml: bytes, vehicle_ids: Collection[str]) -> bytes:
    """The route file without the vehicles whose ID is in ``vehicle_ids`` (canonical XML)."""
    drop = set(vehicle_ids)
    root = _parse(routes_xml)
    for vehicle in list(root):
        if vehicle.tag in _VEHICLE_TAGS and vehicle.attrib.get("id") in drop:
            root.remove(vehicle)
    return canonical_xml(root)


def requested_trips_of(routes_xml: bytes) -> dict[str, str]:
    """``{vehicle ID: Vehicle_Class}`` of every vehicle in the demand routes file."""
    return {
        vehicle.attrib["id"]: vehicle.attrib.get("type", "")
        for vehicle in _parse(routes_xml)
        if vehicle.tag == "vehicle" and "id" in vehicle.attrib
    }


@dataclass(frozen=True)
class RunRoutability:
    """Run-level routability (RF-25): per class, requested = routed + unroutable. No ``bus``."""

    requested_trips: int
    routed_trips: int
    unroutable_trips: int
    by_vehicle_class: Mapping[str, ClassCounts]
    unroutable_trip_ids: tuple[str, ...]


def compose_routability(
    requested: RoutabilityReport,
    candidate: RoutabilityReport,
    *,
    requested_ids: Mapping[str, str],
    candidate_ids: Collection[str],
) -> RunRoutability:
    """Compose the run's routability from the two reports (3.11, 3.19, 3.20).

    ``requested`` is the demand file on the base network, ``candidate`` the rerouted file on the
    candidate network. Per class, ``requestedTrips`` is the demand count, ``routedTrips`` the
    candidate's routed count (never above it) and ``unroutableTrips`` the difference. The
    unroutable IDs are the requested IDs that are not routed in the candidate file. Trips that
    ``duarouter`` dropped have no vehicle in the candidate file, so ``requested_ids`` and
    ``candidate_ids`` (the IDs in each file) are needed to name them.

    Raises ``ValueError`` when the reports disagree with the ID sets: that is a caller defect,
    not a user error.
    """
    routed_ids = (set(candidate_ids) - set(candidate.unroutable_trip_ids)) & set(requested_ids)
    unroutable_ids = tuple(sorted(set(requested_ids) - routed_ids))
    by_class: dict[str, ClassCounts] = {}
    for vehicle_class in VEHICLE_CLASSES:
        asked = requested.by_vehicle_class[vehicle_class].requested_trips
        routed = min(candidate.by_vehicle_class[vehicle_class].routed_trips, asked)
        by_class[vehicle_class] = ClassCounts(asked, routed, asked - routed)
    total_requested = sum(c.requested_trips for c in by_class.values())
    total_routed = sum(c.routed_trips for c in by_class.values())
    if total_requested != len(requested_ids) or total_requested - total_routed != len(
        unroutable_ids
    ):
        raise ValueError("routability reports disagree with the trip ID sets")
    return RunRoutability(
        total_requested,
        total_routed,
        total_requested - total_routed,
        by_class,
        unroutable_ids,
    )


@dataclass(frozen=True)
class GateResult:
    fraction: Fraction
    exceeded: bool  # above maxUnroutableFraction: the run fails (3.13)
    warn: bool  # above zero and within the limit: simulate the routed trips, warn (3.12)


def unroutable_gate(routability: RunRoutability, max_fraction: str) -> GateResult:
    """``Fraction(unroutable, requested) > Fraction(max_fraction)`` exceeds the limit."""
    limit = Fraction(max_fraction)
    fraction = (
        Fraction(routability.unroutable_trips, routability.requested_trips)
        if routability.requested_trips
        else Fraction(0)
    )
    return GateResult(fraction, fraction > limit, 0 < fraction <= limit)


def enforce_unroutable_gate(routability: RunRoutability, max_fraction: str) -> GateResult:
    """Exit 3 with ``UNROUTABLE_OVER_LIMIT`` (``DEMAND_UNROUTABLE_THRESHOLD``) carrying the
    three counts when the fraction is over the limit; otherwise the gate result."""
    result = unroutable_gate(routability, max_fraction)
    if result.exceeded:
        raise validation_failure(
            "UNROUTABLE_OVER_LIMIT",
            requested=routability.requested_trips,
            routed=routability.routed_trips,
            unroutable=routability.unroutable_trips,
            counts={
                "requestedTrips": routability.requested_trips,
                "routedTrips": routability.routed_trips,
                "unroutableTrips": routability.unroutable_trips,
            },
        )
    return result
