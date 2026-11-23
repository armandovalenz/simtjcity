"""``build_default_request``: the default Demand_Request of a READY network (requirement 16, D-15).

A pure function. It takes the parsed network of a ``READY`` network revision, the
``DefaultDemandInputs`` (the gateway list the Default_Zone_Set_Builder produced) and the
Default_Assumptions, and returns the ``DemandRequest`` a user could have typed, plus the
Default_Profile that records every value used. ``run_build`` then builds, routes, validates and
persists that request through the same pipeline as any other: there is no second build path.

Everything volume-related is **synthetic**: each number comes from ``DEFAULT_ASSUMPTIONS``
(a table of approved hypotheses) and from the capacities of the gateway edges, never from observed
traffic. The function reads no clock, random source, environment variable or filesystem listing
order (16.9), so the same network, inputs and ``assumptionsVersion`` give a byte-identical request.

Volumes are computed in exact rational arithmetic and rounded half up once per pair, so no float
rounding decides a result.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from fractions import Fraction
from typing import Any, Final, Protocol

from simtj_contracts import DefaultDemandInputs, DemandRequest
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_demand.allocation import cell_trip_total, slice_allocation, split_by_class
from simtj_demand.default_assumptions import (
    OTHER_ROAD_CLASS,
    ROAD_CLASSES,
    DefaultAssumptions,
    assumptions_for,
)
from simtj_demand.errors import BuilderError

SCHEMA_VERSION: Final = "1.0.0"
_DIRECTION: Final = {"IN": "SOURCE", "OUT": "SINK", "BOTH": "BOTH"}


class _LaneLike(Protocol):
    def allows(self, vclass: str) -> bool: ...


class _EdgeLike(Protocol):
    def getType(self) -> str: ...  # noqa: N802 - sumolib spelling
    def getLanes(self) -> list[Any]: ...  # noqa: N802


class NetworkLike(Protocol):
    """The part of ``sumolib.net.Net`` the function reads: lanes and edge ``type`` only (A-17)."""

    def hasEdge(self, edge_id: str) -> bool: ...  # noqa: N802
    def getEdge(self, edge_id: str) -> _EdgeLike: ...  # noqa: N802


@dataclass(frozen=True)
class DefaultBuild:
    """A default Demand_Request and its Default_Profile (``assumptions.defaultProfile``, wire)."""

    request: DemandRequest
    profile: dict[str, Any]


def road_class(edge_type: str | None) -> str:
    """The rate key of an edge ``type`` (16.3).

    netconvert writes ``highway.primary`` and, for an edge with several OSM tags, joins them with
    ``|`` (``highway.primary|railway.tram``). The first ``highway.*`` entry decides. A type that is
    not exactly ``primary``, ``secondary`` or ``tertiary`` (a ``_link``, ``trunk``, ``residential``,
    an empty or missing type) is "every other type".
    """
    if not edge_type:
        return OTHER_ROAD_CLASS
    parts = [p.strip() for p in edge_type.split("|")]
    highway = next((p for p in parts if p.startswith("highway.")), parts[0])
    name = highway.removeprefix("highway.")
    return name if name in ROAD_CLASSES else OTHER_ROAD_CLASS


def _decimal(value: float) -> Fraction:
    """The exact decimal a table share is written as (``0.3`` is 3/10, not its binary neighbour)."""
    return Fraction(repr(value))


def _round_half_up(value: Fraction) -> int:
    return (value * 2 + 1) // 2


def gateway_capacity(net: NetworkLike, edge_id: str, assumptions: DefaultAssumptions) -> int | None:
    """16.3 and 16.4: the capacity of a Gateway_Edge, or ``None`` when it must be left out.

    ``None`` for an ``edgeId`` that is not an edge of the network and for an edge with no lane
    that allows ``passenger``.
    """
    if not net.hasEdge(edge_id):
        return None
    edge = net.getEdge(edge_id)
    lanes = sum(1 for lane in edge.getLanes() if lane.allows("passenger"))
    if lanes == 0:
        return None
    rate = assumptions.rate_per_lane[road_class(edge.getType())]
    return min(assumptions.gateway_edge_cap, lanes * rate)


def build_default_request(
    net: NetworkLike,
    inputs: DefaultDemandInputs,
    assumptions: DefaultAssumptions | None = None,
    *,
    project_id: str,
) -> DefaultBuild:
    """The default Demand_Request and Default_Profile (16.1 to 16.9, 16.12).

    Raises ``BuilderError("DEFAULT_DEMAND_NO_GATEWAYS")`` when no usable Gateway_Edge has a SOURCE
    direction, or none has a SINK direction (16.12).

    ``assumptions`` is the table row to use. When omitted, the row named by
    ``inputs.assumptions_version`` is read from ``DEFAULT_ASSUMPTIONS`` (an unknown version raises
    ``INTERNAL_ERROR``). ``default-demand-1.0.0`` emits ``passenger`` and ``truck`` cells;
    ``default-demand-1.1.0`` adds ``motorcycle`` (3d-sumo-scene Requirement 14).
    """
    if assumptions is None:
        assumptions = assumptions_for(inputs.assumptions_version)
    if inputs.assumptions_version != assumptions.assumptions_version:
        raise BuilderError("INTERNAL_ERROR")
    gateways = sorted(inputs.gateway_edges, key=lambda g: (g.zone_id, g.edge_id))

    # 16.3, 16.4, 16.5: capacities, exclusions and Traffic_Inputs.
    traffic_inputs: list[dict[str, str]] = []
    capacities: list[tuple[str, str, str, int]] = []  # zone, edge, direction, capacity
    excluded = 0
    for gateway in gateways:
        capacity = gateway_capacity(net, gateway.edge_id, assumptions)
        if capacity is None:
            excluded += 1
            continue
        direction = _DIRECTION[gateway.direction]
        traffic_inputs.append(
            {"zoneId": gateway.zone_id, "edgeId": gateway.edge_id, "direction": direction}
        )
        capacities.append((gateway.zone_id, gateway.edge_id, direction, capacity))

    source: dict[str, int] = defaultdict(int)
    sink: dict[str, int] = defaultdict(int)
    for zone_id, _edge_id, direction, capacity in capacities:
        if direction in ("SOURCE", "BOTH"):
            source[zone_id] += capacity
        if direction in ("SINK", "BOTH"):
            sink[zone_id] += capacity
    if not any(source.values()) or not any(sink.values()):
        raise BuilderError("DEFAULT_DEMAND_NO_GATEWAYS")

    # 16.6: pair volumes in vehicles per hour, exact.
    through = _decimal(assumptions.through_traffic_share)
    intrazonal = _decimal(assumptions.intrazonal_share)
    internal = inputs.internal_zone_id
    surrounding = sorted({zone_id for zone_id, *_ in capacities})
    total_source = sum(source.values())
    total_sink = sum(sink.values())
    pairs: dict[tuple[str, str], Fraction] = defaultdict(Fraction)
    for origin in surrounding:
        if source[origin] <= 0:
            continue
        pairs[(origin, internal)] += source[origin] * (1 - through)
        others = [z for z in surrounding if z != origin and sink[z] > 0]
        other_sink = sum(sink[z] for z in others)
        for destination in others:
            pairs[(origin, destination)] += (
                source[origin] * through * Fraction(sink[destination], other_sink)
            )
    for destination in surrounding:
        if sink[destination] > 0:
            pairs[(internal, destination)] += (
                total_source * (1 - through) * Fraction(sink[destination], total_sink)
            )
    pairs[(internal, internal)] += total_source * intrazonal

    # 16.6: integer pair volumes, split among the classes of the table by largest remainder.
    classes = assumptions.vehicle_classes
    with_motorcycle = "motorcycle" in classes
    shares = [assumptions.vehicle_class_split[c] for c in classes]
    permille = assumptions.split_permille() if with_motorcycle else ()
    cells: list[dict[str, Any]] = []
    for (origin, destination), exact in sorted(pairs.items()):
        volume = _round_half_up(exact)
        if volume <= 0:
            continue
        counts = (
            split_by_class(volume, permille)
            if with_motorcycle
            else slice_allocation(volume, shares)
        )
        for vehicle_class, count in zip(classes, counts, strict=True):
            if count > 0:
                cells.append(
                    {
                        "originZoneId": origin,
                        "destinationZoneId": destination,
                        "vehicleClass": vehicle_class,
                        "vehiclesPerHour": count,
                    }
                )
    # 16.7: budget scaling.
    window = assumptions.time_profile["timeWindow"]
    total_trips = sum(cell_trip_total(c["vehiclesPerHour"], _Window(window)) for c in cells)
    budget_scale = 1.0
    if total_trips > assumptions.trip_budget:
        scaled = []
        for cell in cells:
            volume = cell["vehiclesPerHour"] * assumptions.trip_budget // total_trips
            if volume > 0:
                scaled.append({**cell, "vehiclesPerHour": volume})
        cells = scaled
        budget_scale = float(Fraction(assumptions.trip_budget, total_trips))

    # 16.9: sorted output.
    cells.sort(key=lambda c: (c["originZoneId"], c["destinationZoneId"], c["vehicleClass"]))
    traffic_inputs.sort(key=lambda t: (t["zoneId"], t["edgeId"]))
    time_profile = {
        "timeWindow": dict(window),
        "sliceSeconds": assumptions.time_profile["sliceSeconds"],
        "sliceShares": list(assumptions.time_profile["sliceShares"]),
    }
    request = DemandRequest.model_validate(
        {
            "schemaVersion": SCHEMA_VERSION,
            "projectId": project_id,
            "networkRevisionId": inputs.network_revision_id,
            "zoneSetRevisionId": inputs.zone_set_revision_id,
            "trafficInputs": traffic_inputs,
            "odMatrix": cells,
            "timeProfile": time_profile,
            "seed": assumptions.seed,
        }
    )
    profile = {
        "ratePerLaneVehiclesPerHour": dict(assumptions.rate_per_lane),
        "gatewayEdgeCapVehiclesPerHour": assumptions.gateway_edge_cap,
        "vehicleClassSplit": dict(assumptions.vehicle_class_split),
        "throughTrafficShare": assumptions.through_traffic_share,
        "intrazonalShare": assumptions.intrazonal_share,
        "tripBudget": assumptions.trip_budget,
        "gatewayEdgeCount": len(gateways),
        "excludedGatewayEdges": excluded,
        "budgetScale": budget_scale,
        "gatewayCapacities": [
            {"edgeId": edge_id, "capacityVehiclesPerHour": capacity}
            for _zone, edge_id, _direction, capacity in capacities
        ],
    }
    if with_motorcycle:
        # 3d-sumo-scene 14.6: the motorcycle volume answers "where did this number come from?".
        profile["motorcycleVehiclesPerHour"] = sum(
            c["vehiclesPerHour"] for c in cells if c["vehicleClass"] == "motorcycle"
        )
    return DefaultBuild(request=request, profile=profile)


@dataclass(frozen=True)
class _Window:
    """Adapter for ``cell_trip_total`` over the plain table dict."""

    raw: Any

    @property
    def start_seconds(self) -> int:
        return int(self.raw["startSeconds"])

    @property
    def end_seconds(self) -> int:
        return int(self.raw["endSeconds"])


def default_request_bytes(build: DefaultBuild) -> bytes:
    """Canonical JSON of the request, for the determinism property (16.9, 16.15)."""
    return canonical_json(to_wire(build.request)).encode("utf-8")
