"""Semantic validation, layer 2 (design "Validation layer 2", checks 1 to 14). Pure core."""

from dataclasses import dataclass

from simtj_contracts import (
    SLICE_SHARE_SUM_TOLERANCE,
    VEHICLE_CLASSES,
    DemandRequest,
)

from simtj_demand.allocation import cell_trip_total
from simtj_demand.errors import BuilderIssue, make_issue
from simtj_demand.zones import ZoneIndex, effective_zones

_WINDOW_PATH = "/timeProfile/timeWindow"
_PROFILE_PATH = "/timeProfile"
_SHARES_PATH = "/timeProfile/sliceShares"
_VALIDATION = "VALIDATION_ERROR"


@dataclass(frozen=True)
class DemandLimits:
    max_demand_trips: int
    max_demand_window_seconds: int
    max_demand_build_seconds: int
    max_unroutable_fraction: float


def validate_semantics(
    req: DemandRequest,
    index: ZoneIndex,
    limits: DemandLimits,
    *,
    bicycle_enabled: bool,
) -> list[BuilderIssue]:
    """Every issue found, in check order. The first issue's code is the top-level code.

    ``req.time_profile`` must be present: the default Time_Profile is applied beforehand (11.11).
    """
    profile = req.time_profile
    if not hasattr(profile, "time_window"):
        raise ValueError("time profile must be applied before semantic validation")
    window = profile.time_window
    length = window.end_seconds - window.start_seconds
    slice_seconds = profile.slice_seconds
    issues: list[BuilderIssue] = []

    # 1 to 6: time data.
    if length <= 0 or length % 3600 != 0:
        issues.append(make_issue(_VALIDATION, _WINDOW_PATH))
    if length > limits.max_demand_window_seconds:
        issues.append(make_issue(_VALIDATION, _WINDOW_PATH))
    divides = length > 0 and length % slice_seconds == 0
    if not divides:
        issues.append(make_issue(_VALIDATION, _PROFILE_PATH))
    if window.start_seconds % 60 != 0 or slice_seconds % 60 != 0:
        issues.append(make_issue(_VALIDATION, _PROFILE_PATH))
    shares = list(profile.slice_shares)
    if divides and len(shares) != length // slice_seconds:
        issues.append(make_issue(_VALIDATION, _SHARES_PATH))
    if any(s < 0 for s in shares) or abs(sum(shares) - 1.0) > SLICE_SHARE_SUM_TOLERANCE:
        issues.append(make_issue(_VALIDATION, _SHARES_PATH))
    time_data_valid = not issues

    zones = index.zones
    cells = list(req.od_matrix)

    # 7: cell count.
    if len(cells) > len(zones) ** 2 * len(VEHICLE_CLASSES):
        issues.append(make_issue(_VALIDATION, "/odMatrix"))

    # 8: unknown zones.
    for i, cell in enumerate(cells):
        if cell.origin_zone_id not in zones:
            issues.append(make_issue("OD_UNKNOWN_ZONE", f"/odMatrix/{i}/originZoneId"))
        if cell.destination_zone_id not in zones:
            issues.append(make_issue("OD_UNKNOWN_ZONE", f"/odMatrix/{i}/destinationZoneId"))

    # 9: Surrounding self pair.
    for i, cell in enumerate(cells):
        origin = zones.get(cell.origin_zone_id)
        if (
            origin is not None
            and origin.kind == "SURROUNDING"
            and cell.origin_zone_id == cell.destination_zone_id
        ):
            issues.append(make_issue("OD_SURROUNDING_SELF_PAIR", f"/odMatrix/{i}"))

    # 10: bicycle switch (SD-14).
    if not bicycle_enabled:
        for i, cell in enumerate(cells):
            if cell.vehicle_class == "bicycle":
                issues.append(make_issue("INVALID_ENUM", f"/odMatrix/{i}/vehicleClass"))

    # 11: Traffic_Inputs sit on gateway edges of Surrounding_Zones.
    for k, item in enumerate(req.traffic_inputs):
        zone = zones.get(item.zone_id)
        if zone is None or zone.kind != "SURROUNDING" or item.edge_id not in zone.gateway_edge_ids:
            issues.append(make_issue("TRAFFIC_INPUT_NOT_GATEWAY", f"/trafficInputs/{k}/edgeId"))

    # 12 and 13: demand needs a source at the origin and a sink at the destination.
    effective = effective_zones(index, req.traffic_inputs)
    for i, cell in enumerate(cells):
        if cell.vehicles_per_hour > 0 and cell.origin_zone_id in effective:
            if not effective[cell.origin_zone_id].sources:
                issues.append(make_issue("ZONE_HAS_NO_SOURCE", f"/odMatrix/{i}/originZoneId"))
    for i, cell in enumerate(cells):
        if cell.vehicles_per_hour > 0 and cell.destination_zone_id in effective:
            if not effective[cell.destination_zone_id].sinks:
                issues.append(make_issue("ZONE_HAS_NO_SINK", f"/odMatrix/{i}/destinationZoneId"))

    # 14: trip cap, only when nothing else was found (Cell_Trip_Total needs valid time data).
    if not issues and time_data_valid:
        total = sum(cell_trip_total(c.vehicles_per_hour, window) for c in cells)
        if total > limits.max_demand_trips:
            issues.append(make_issue("DEMAND_TRIP_CAP_EXCEEDED", None))
    return issues
