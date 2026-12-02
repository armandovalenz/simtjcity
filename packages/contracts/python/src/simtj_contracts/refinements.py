"""Refinements (RF-nn) as pure functions (design "Refinement register").

Each function is the Python twin of one Zod ``.superRefine`` and returns the issues it
finds, in check order, with the same paths and field codes as the TS side. Paths are
relative to the model the refinement runs on; Pydantic prefixes the enclosing location
when that model is nested. The public models in ``models.py`` call these functions from
``@model_validator(mode="after")`` and raise every issue at once.

No I/O, clock or environment access. Contract families add their RF-nn functions here as
they land.
"""

import math
import re
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass

from simtj_contracts._generated.constants import (
    BETTER_DIRECTION,
    DELTA_RELATIVE_TOLERANCE,
    ERROR_CODE_TABLE,
    MAX_DELTA_PERCENT,
    MAX_EMAIL_LOCAL_PART_LENGTH,
    MAX_POLYGON_VERTICES,
    MAX_RUN_DURATION_SECONDS,
    MAX_S3_KEY_LENGTH,
    MAX_SIM_TIME_SECONDS,
    MAX_TEXT_ITEM_LENGTH,
    MAX_TLS_LINK_COUNT,
    METRIC_UNITS,
    MIN_RUN_DURATION_SECONDS,
    RUN_TRANSITIONS,
    SERVICE_REGION_BBOX_WGS84,
    SLICE_SHARE_SUM_TOLERANCE,
    SYNTHETIC_DEMAND_LIMITATION,
    SYSTEM_ACTOR_ID,
)
from simtj_contracts.helpers import (
    _epoch_millis_of_valid_timestamp,
    _expires_at_of_valid_timestamp,
)
from simtj_contracts.operation_target import Operation, operation_target_key

type IssuePath = tuple[str | int, ...]


@dataclass(frozen=True, slots=True)
class RefinementIssue:
    """One refinement issue: path relative to the refined model, field code, optional top code."""

    path: IssuePath
    field_code: str
    top_code: str | None = None


_MIN_RING_POSITIONS = 4
_BOX_RING_POSITIONS = 5
_BOX_CORNERS = 4


def check_polygon(
    coordinates: Sequence[Sequence[tuple[float, float]]], prefix: IssuePath = ()
) -> list[RefinementIssue]:
    """RF-11: closed rings of at least 4 positions, at most MAX_POLYGON_VERTICES in total.

    The Python twin of the TS ``PolygonSchema`` refinement. Every position is already a
    well-formed WGS84 position (the base model checks the range first, and the TS guard skips
    this check when one is not). ``prefix`` is the path of the polygon in the refined model.
    """
    issues: list[RefinementIssue] = []
    total = 0
    for r, ring in enumerate(coordinates):
        total += len(ring)
        if len(ring) < _MIN_RING_POSITIONS:
            issues.append(
                RefinementIssue(path=(*prefix, "coordinates", r), field_code="TOO_FEW_ITEMS")
            )
        elif ring[0] != ring[-1]:
            issues.append(
                RefinementIssue(path=(*prefix, "coordinates", r), field_code="INVARIANT_VIOLATED")
            )
    if total > MAX_POLYGON_VERTICES:
        issues.append(RefinementIssue(path=(*prefix, "coordinates"), field_code="TOO_MANY_ITEMS"))
    return issues


def _is_axis_aligned_box(coordinates: Sequence[Sequence[tuple[float, float]]]) -> bool:
    if len(coordinates) != 1 or len(coordinates[0]) != _BOX_RING_POSITIONS:
        return False
    ring = coordinates[0]
    corners = ring[:_BOX_CORNERS]
    if len(set(corners)) != _BOX_CORNERS:
        return False
    for i in range(_BOX_CORNERS):
        (lon_a, lat_a), (lon_b, lat_b) = ring[i], ring[i + 1]
        if (lon_a != lon_b) == (lat_a != lat_b):  # exactly one axis changes per edge
            return False
    lons = [p[0] for p in corners]
    lats = [p[1] for p in corners]
    return max(lons) - min(lons) > 0 and max(lats) - min(lats) > 0


def check_axis_aligned_box(
    coordinates: Sequence[Sequence[tuple[float, float]]], prefix: IssuePath = ()
) -> list[RefinementIssue]:
    """RF-11 then RF-11b: an Axis_Aligned_Box is a closed ring of 4 distinct corners.

    The RF-11 issues, when there are any, are the only result. Otherwise a non-box is one
    ``NOT_A_BOX`` at ``<prefix>/coordinates/0`` (the TS ``AxisAlignedBoxSchema``).
    """
    polygon_issues = check_polygon(coordinates, prefix)
    if polygon_issues:
        return polygon_issues
    if not _is_axis_aligned_box(coordinates):
        return [RefinementIssue(path=(*prefix, "coordinates", 0), field_code="NOT_A_BOX")]
    return []


def check_exactly_one_member_identifier(
    has_user_sub: bool, has_email: bool
) -> list[RefinementIssue]:
    """RF-36: a membership request names the member by exactly one of ``userSub`` or ``email``.

    Neither present: ``INVARIANT_VIOLATED`` at ``/userSub`` and at ``/email``. Both present:
    one at ``/email`` (22.2).
    """
    if not has_user_sub and not has_email:
        return [
            RefinementIssue(path=("userSub",), field_code="INVARIANT_VIOLATED"),
            RefinementIssue(path=("email",), field_code="INVARIANT_VIOLATED"),
        ]
    if has_user_sub and has_email:
        return [RefinementIssue(path=("email",), field_code="INVARIANT_VIOLATED")]
    return []


def check_retryable(
    code: str, retryable: bool, path: IssuePath = ("retryable",)
) -> list[RefinementIssue]:
    """RF-15: ``retryable`` equals ``ERROR_CODE_TABLE[code].retryable`` (6.3, 24.28, 26.5).

    ``path`` is the path of the ``retryable`` field relative to the refined model, so
    ``DemandBuild.failure`` and ``ProjectDeletionRecord.failure`` reuse the check with
    ``("failure", "retryable")``. A code outside the table is left to the enum check of the
    base shape, which runs first.
    """
    row = ERROR_CODE_TABLE.get(code)
    if row is None or row["retryable"] == retryable:
        return []
    return [RefinementIssue(path=path, field_code="INVARIANT_VIOLATED")]


def check_email_local_part(email: str, path: IssuePath = ("email",)) -> list[RefinementIssue]:
    """RF-26: the email local part is at most ``MAX_EMAIL_LOCAL_PART_LENGTH`` (23.27, 23.28).

    The twin of the TS ``EmailSchema`` ``.superRefine``. The overall length and the lowercase
    shape are the base field's ``max_length`` and ``pattern``; only the local-part length is
    checked here, reported as ``TOO_LONG`` at ``/email`` (23.28). The local part is everything
    before the last ``@``; a string with no ``@`` fails the base pattern first.
    """
    at = email.rfind("@")
    local = email if at == -1 else email[:at]
    if len(local) > MAX_EMAIL_LOCAL_PART_LENGTH:
        return [RefinementIssue(path=path, field_code="TOO_LONG")]
    return []


_SR_MIN_LON, _SR_MIN_LAT, _SR_MAX_LON, _SR_MAX_LAT = SERVICE_REGION_BBOX_WGS84


def _position_in_service_region(position: tuple[float, float]) -> bool:
    lon, lat = position
    return _SR_MIN_LON <= lon <= _SR_MAX_LON and _SR_MIN_LAT <= lat <= _SR_MAX_LAT


def check_study_area(
    status: str,
    boundary_ring: Sequence[tuple[float, float]],
    bbox: tuple[float, float, float, float],
    has_network_revision_id: bool,
    has_failure: bool,
    has_default_demand: bool = False,
) -> list[RefinementIssue]:
    """RF-12: the StudyArea geometry and status couplings (2.5, DC-5).

    The Python twin of the TS ``StudyAreaSchema`` ``.superRefine``. The model's
    ``@model_validator(mode="after")`` runs only after every field parsed, so every position
    is already a well-formed WGS84 position and the ring is a closed Axis_Aligned_Box; a
    coordinate past its bound fails the base model before this runs, matching the TS guard
    that skips the geometry checks then.

    Checks run in field order:

    - the bounding box has ``minLon < maxLon`` and ``minLat < maxLat`` (RF-11c twin for the
      StudyArea bbox, which the generated plain-tuple field does not enforce); when it fails,
      the region and extent checks are skipped, as the TS guard skips them for an ill-formed
      bbox;
    - every boundary position lies inside ``SERVICE_REGION_BBOX_WGS84`` (``/boundary``,
      ``OUTSIDE_SERVICE_REGION``);
    - the bounding box lies inside the service region (``/bboxWgs84``,
      ``OUTSIDE_SERVICE_REGION``);
    - the bounding box equals the boundary extent (``/bboxWgs84``, ``INVARIANT_VIOLATED``);
    - ``networkRevisionId`` is present exactly when ``status`` is ``READY``;
    - ``failure`` is present exactly when ``status`` is ``FAILED``;
    - ``defaultDemand`` is present only when ``status`` is ``READY`` (D-15, DC-43).
    """
    issues: list[RefinementIssue] = []
    min_lon, min_lat, max_lon, max_lat = bbox
    bbox_well_formed = min_lon < max_lon and min_lat < max_lat
    if not bbox_well_formed:
        issues.append(RefinementIssue(path=("bboxWgs84",), field_code="INVARIANT_VIOLATED"))
    else:
        if not all(_position_in_service_region(p) for p in boundary_ring):
            issues.append(RefinementIssue(path=("boundary",), field_code="OUTSIDE_SERVICE_REGION"))
        bbox_inside = (
            min_lon >= _SR_MIN_LON
            and min_lat >= _SR_MIN_LAT
            and max_lon <= _SR_MAX_LON
            and max_lat <= _SR_MAX_LAT
        )
        if not bbox_inside:
            issues.append(RefinementIssue(path=("bboxWgs84",), field_code="OUTSIDE_SERVICE_REGION"))
        lons = [p[0] for p in boundary_ring]
        lats = [p[1] for p in boundary_ring]
        extent_matches = (
            boundary_ring
            and min_lon == min(lons)
            and min_lat == min(lats)
            and max_lon == max(lons)
            and max_lat == max(lats)
        )
        if not extent_matches:
            issues.append(RefinementIssue(path=("bboxWgs84",), field_code="INVARIANT_VIOLATED"))

    if (status == "READY") != has_network_revision_id:
        issues.append(RefinementIssue(path=("networkRevisionId",), field_code="INVARIANT_VIOLATED"))
    if (status == "FAILED") != has_failure:
        issues.append(RefinementIssue(path=("failure",), field_code="INVARIANT_VIOLATED"))
    if has_default_demand and status != "READY":
        issues.append(RefinementIssue(path=("defaultDemand",), field_code="INVARIANT_VIOLATED"))
    return issues


def check_unique_artifact_s3_keys(s3_keys: Sequence[str]) -> list[RefinementIssue]:
    """RF-28: ``artifacts[].s3Key`` is unique (3.2, 9.4).

    The Python twin of the TS ``refineUniqueArtifactS3Keys``. Walks the keys in order and
    reports a ``DUPLICATE`` issue at ``/artifacts/{k}/s3Key`` for each key that repeats one
    seen earlier, matching the TS side position for position. Shared by
    ``NetworkRevisionManifest``, ``DemandRevisionManifest`` and ``ZoneSetManifest``.
    """
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for index, key in enumerate(s3_keys):
        if key in seen:
            issues.append(
                RefinementIssue(path=("artifacts", index, "s3Key"), field_code="DUPLICATE")
            )
        else:
            seen.add(key)
    return issues


def _check_unique_edge_list(
    edges: Sequence[str], list_name: str, prefix: IssuePath
) -> list[RefinementIssue]:
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for index, edge in enumerate(edges):
        if edge in seen:
            issues.append(
                RefinementIssue(
                    path=(*prefix, "properties", list_name, index), field_code="DUPLICATE"
                )
            )
        else:
            seen.add(edge)
    return issues


def check_zone_properties(
    kind: str,
    gateway_edge_ids: Sequence[str],
    source_edge_ids: Sequence[str] | None,
    sink_edge_ids: Sequence[str] | None,
    prefix: IssuePath = (),
) -> list[RefinementIssue]:
    """RF-16: the Zone / ZoneInput kind and edge-list rules (24.7, 24.8).

    The Python twin of the TS ``refineZoneProperties``. ``source_edge_ids`` and
    ``sink_edge_ids`` are ``None`` for a ZoneInput, whose properties omit the two derived
    lists (24.6); they are then treated as absent, as the TS side does. ``prefix`` is the
    path of the enclosing Zone feature: empty for a standalone ``Zone`` / ``ZoneInput``,
    ``("features", k)`` or ``("zones", "features", k)`` when the feature sits inside a
    ``ZoneSet`` or ``CreateZoneSetRequest`` and that container's validator calls this
    function per feature, matching the way Zod runs the per-feature refinement.

    Checks, in TS order:

    - every present edge list is unique (``DUPLICATE`` at ``…/properties/<list>/{k}``);
    - an INTERNAL zone has an empty ``gatewayEdgeIds`` (24.7), else one
      ``INVARIANT_VIOLATED`` at ``…/properties/gatewayEdgeIds``;
    - a SURROUNDING zone's ``sourceEdgeIds``/``sinkEdgeIds`` entries are all gateway edges
      (24.8), else one ``INVARIANT_VIOLATED`` per offending entry naming it.
    """
    issues: list[RefinementIssue] = []
    issues.extend(_check_unique_edge_list(gateway_edge_ids, "gatewayEdgeIds", prefix))
    if source_edge_ids is not None:
        issues.extend(_check_unique_edge_list(source_edge_ids, "sourceEdgeIds", prefix))
    if sink_edge_ids is not None:
        issues.extend(_check_unique_edge_list(sink_edge_ids, "sinkEdgeIds", prefix))

    if kind == "INTERNAL":
        if len(gateway_edge_ids) > 0:
            issues.append(
                RefinementIssue(
                    path=(*prefix, "properties", "gatewayEdgeIds"),
                    field_code="INVARIANT_VIOLATED",
                )
            )
        return issues

    gateways = set(gateway_edge_ids)
    for list_name, edges in (
        ("sourceEdgeIds", source_edge_ids),
        ("sinkEdgeIds", sink_edge_ids),
    ):
        for index, edge in enumerate(edges or ()):
            if edge not in gateways:
                issues.append(
                    RefinementIssue(
                        path=(*prefix, "properties", list_name, index),
                        field_code="INVARIANT_VIOLATED",
                    )
                )
    return issues


def check_unique_zone_identity(
    features: Sequence[tuple[str, str]], prefix: IssuePath
) -> list[RefinementIssue]:
    """RF-17: ``zoneId`` and ``name`` are unique across a feature collection.

    The Python twin of the TS ``refineUniqueZoneIdentity``. ``features`` is the list of
    ``(zoneId, name)`` pairs in order; ``prefix`` is the path of the feature array
    (``("features",)`` for ``ZoneSet``, ``("zones", "features")`` for
    ``CreateZoneSetRequest``). A repeat is reported at ``…/{k}/properties/zoneId`` with
    field code ``DUPLICATE_ZONE_ID`` and at ``…/{k}/properties/name`` with
    ``DUPLICATE_ZONE_NAME``.
    """
    issues: list[RefinementIssue] = []
    seen_ids: set[str] = set()
    seen_names: set[str] = set()
    for index, (zone_id, name) in enumerate(features):
        if zone_id in seen_ids:
            issues.append(
                RefinementIssue(
                    path=(*prefix, index, "properties", "zoneId"),
                    field_code="DUPLICATE_ZONE_ID",
                )
            )
        else:
            seen_ids.add(zone_id)
        if name in seen_names:
            issues.append(
                RefinementIssue(
                    path=(*prefix, index, "properties", "name"),
                    field_code="DUPLICATE_ZONE_NAME",
                )
            )
        else:
            seen_names.add(name)
    return issues


def check_zone_set_manifest(
    zone_count: int, artifact_roles: Sequence[str], s3_keys: Sequence[str]
) -> list[RefinementIssue]:
    """RF-18 and RF-28 for ``ZoneSetManifest`` (24.13).

    The Python twin of the TS ``ZoneSetManifestSchema`` ``.superRefine``, in field order:

    - ``zoneCount`` floor of 1 (the base bound caps it at MAX_ZONES): an ``OUT_OF_RANGE``
      at ``/zoneCount`` when it is below 1;
    - exactly one artifact per role ``zonesGeojson`` and ``zonesTaz`` (RF-18): one
      ``INVARIANT_VIOLATED`` at ``/artifacts`` per role not present exactly once;
    - ``artifacts[].s3Key`` unique (RF-28).
    """
    issues: list[RefinementIssue] = []
    if zone_count < 1:
        issues.append(RefinementIssue(path=("zoneCount",), field_code="OUT_OF_RANGE"))
    for role in ("zonesGeojson", "zonesTaz"):
        if sum(1 for r in artifact_roles if r == role) != 1:
            issues.append(RefinementIssue(path=("artifacts",), field_code="INVARIANT_VIOLATED"))
    issues.extend(check_unique_artifact_s3_keys(s3_keys))
    return issues


def check_unique_od_keys(
    cells: Sequence[tuple[str, str, str]], prefix: IssuePath = ()
) -> list[RefinementIssue]:
    """RF-19: the OD_Keys of an OdMatrix are pairwise distinct (24.17).

    The Python twin of the TS ``refineUniqueOdKeys``. ``cells`` is the list of
    ``(originZoneId, destinationZoneId, vehicleClass)`` triples in order. ``prefix`` is the
    path of the matrix array: ``()`` for a standalone ``OdMatrix`` (pointer ``/{k}``),
    ``("odMatrix",)`` when the matrix is nested in a request (pointer ``/odMatrix/{k}``).
    Each repeat is reported as ``DUPLICATE`` at the second occurrence.
    """
    issues: list[RefinementIssue] = []
    seen: set[tuple[str, str, str]] = set()
    for index, key in enumerate(cells):
        if key in seen:
            issues.append(RefinementIssue(path=(*prefix, index), field_code="DUPLICATE"))
        else:
            seen.add(key)
    return issues


def check_unique_traffic_input_edges(edge_ids: Sequence[str]) -> list[RefinementIssue]:
    """RF-20: ``trafficInputs[].edgeId`` is unique across a request (24.21).

    The Python twin of the TS ``trafficInputs`` loop in ``refineDemandDraft``. A repeat is
    reported as ``DUPLICATE`` at ``/trafficInputs/{k}`` of the second occurrence.
    """
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for index, edge_id in enumerate(edge_ids):
        if edge_id in seen:
            issues.append(RefinementIssue(path=("trafficInputs", index), field_code="DUPLICATE"))
        else:
            seen.add(edge_id)
    return issues


def check_time_profile(
    start_seconds: int, end_seconds: int, prefix: IssuePath = ("timeWindow",)
) -> list[RefinementIssue]:
    """RF-21: ``endSeconds`` is greater than ``startSeconds`` (24.19).

    The Python twin of the TS ``TimeProfileSchema`` check. Reports ``OUT_OF_RANGE`` at
    ``/timeWindow/endSeconds``. ``prefix`` is ``("timeWindow",)`` for a standalone
    ``TimeProfile`` and ``("timeProfile", "timeWindow")`` when the profile is nested in a
    demand draft, matching the TS pointers. The check runs only when both seconds are
    within the window's own numeric bounds; when a value is itself out of range the base
    ``int`` bound already reports it, so the refinement stays silent and the only defect is
    the base one (R-01), as the TS ``windowOrderViolated`` guard does.
    """

    def in_range(n: int) -> bool:
        return isinstance(n, int) and 0 <= n <= MAX_SIM_TIME_SECONDS

    if not in_range(start_seconds) or not in_range(end_seconds):
        return []
    if end_seconds <= start_seconds:
        return [RefinementIssue(path=(*prefix, "endSeconds"), field_code="OUT_OF_RANGE")]
    return []


def check_demand_draft(
    traffic_input_edge_ids: Sequence[str],
    od_cells: Sequence[tuple[str, str, str]],
    time_window: tuple[int, int] | None,
) -> list[RefinementIssue]:
    """RF-20, RF-19 (nested) and RF-21 over a demand draft (24.20).

    The Python twin of the TS ``refineDemandDraft``, in TS order: RF-20 on
    ``trafficInputs``, then RF-19 on ``odMatrix`` at ``/odMatrix/{k}``, then RF-21 on the
    optional ``timeProfile`` at ``/timeProfile/timeWindow/endSeconds``. ``time_window`` is
    ``None`` when the draft omits ``timeProfile``.
    """
    issues: list[RefinementIssue] = []
    issues.extend(check_unique_traffic_input_edges(traffic_input_edge_ids))
    issues.extend(check_unique_od_keys(od_cells, prefix=("odMatrix",)))
    if time_window is not None:
        issues.extend(
            check_time_profile(time_window[0], time_window[1], prefix=("timeProfile", "timeWindow"))
        )
    return issues


def check_demand_build(
    status: str,
    has_demand_revision_id: bool,
    failure_code: str | None,
    failure_retryable: bool | None,
) -> list[RefinementIssue]:
    """RF-22 and RF-15 for ``DemandBuild`` (24.26, 24.27, 24.28).

    The Python twin of the TS ``DemandBuildSchema`` ``.superRefine``, in field order:

    - RF-22: ``demandRevisionId`` is present exactly when ``status`` is ``READY`` (24.26),
      else one ``INVARIANT_VIOLATED`` at ``/demandRevisionId``;
    - RF-22: ``failure`` is present exactly when ``status`` is ``FAILED`` (24.27), else one
      ``INVARIANT_VIOLATED`` at ``/failure``;
    - RF-15: when a ``failure`` is present, ``failure.retryable`` equals
      ``ERROR_CODE_TABLE[code].retryable`` (24.28), reported at ``/failure/retryable``.

    ``failure_code`` and ``failure_retryable`` are ``None`` when the build has no
    ``failure``.
    """
    issues: list[RefinementIssue] = []
    if (status == "READY") != has_demand_revision_id:
        issues.append(RefinementIssue(path=("demandRevisionId",), field_code="INVARIANT_VIOLATED"))
    has_failure = failure_code is not None
    if (status == "FAILED") != has_failure:
        issues.append(RefinementIssue(path=("failure",), field_code="INVARIANT_VIOLATED"))
    if failure_code is not None and failure_retryable is not None:
        issues.extend(
            check_retryable(failure_code, failure_retryable, path=("failure", "retryable"))
        )
    return issues


def check_demand_pointer(
    status: str,
    has_manifest_s3_key: bool,
    has_manifest_checksum: bool,
    has_failure: bool,
) -> list[RefinementIssue]:
    """Status couplings of ``DemandPointer`` (synthetic-demand gap X-01).

    The Python twin of the TS ``DemandPointerSchema`` ``.superRefine``, in field order:
    ``manifestS3Key`` and ``manifestChecksum`` are each present exactly when ``status`` is
    ``READY``, and ``failure`` is present exactly when ``status`` is ``FAILED``. Each
    violation is one ``INVARIANT_VIOLATED`` at that field's path.
    """
    ready = status == "READY"
    issues: list[RefinementIssue] = []
    if ready != has_manifest_s3_key:
        issues.append(RefinementIssue(path=("manifestS3Key",), field_code="INVARIANT_VIOLATED"))
    if ready != has_manifest_checksum:
        issues.append(RefinementIssue(path=("manifestChecksum",), field_code="INVARIANT_VIOLATED"))
    if (status == "FAILED") != has_failure:
        issues.append(RefinementIssue(path=("failure",), field_code="INVARIANT_VIOLATED"))
    return issues


_DEMAND_ARTIFACT_ROLES = ("odInputs", "vtypes", "trips", "routes")
_VEHICLE_CLASSES = (
    "passenger",
    "taxi",
    "motorcycle",
    "delivery",
    "truck",
    "trailer",
    "coach",
    "bicycle",
)


def check_demand_revision_manifest(
    trip_count: int,
    zone_set_revision_id: str,
    assumptions_zone_set_revision_id: str,
    totals: tuple[int, int, int],
    by_vehicle_class: Sequence[tuple[str, tuple[int, int, int]]],
    artifact_roles: Sequence[str],
    s3_keys: Sequence[str],
) -> list[RefinementIssue]:
    """RF-25 and RF-28 for ``DemandRevisionManifest`` (24.36, 24.37, 24.40).

    The Python twin of the TS ``DemandRevisionManifestSchema`` ``.superRefine``, in field
    order. ``totals`` and each ``by_vehicle_class`` entry hold
    ``(requestedTrips, routedTrips, unroutableTrips)``; ``by_vehicle_class`` is the list of
    ``(vehicleClass, counts)`` pairs in ``VehicleClass`` order.

    - each total balances ``requested = routed + unroutable`` (``/routability/requestedTrips``);
    - each per-class block balances (``/routability/byVehicleClass/<class>/requestedTrips``);
    - the totals equal the sum of the per-class blocks for each of the three counts
      (``/routability/<count>``);
    - ``tripCount`` equals the total routed trips (``/tripCount``);
    - ``assumptions.zoneSetRevisionId`` equals the manifest ``zoneSetRevisionId``
      (``/assumptions/zoneSetRevisionId``, 24.37);
    - exactly one artifact per demand role (``/artifacts``, 24.40);
    - ``artifacts[].s3Key`` unique (RF-28).

    Each mismatch is an ``INVARIANT_VIOLATED``.
    """
    issues: list[RefinementIssue] = []
    requested, routed, unroutable = totals

    if requested != routed + unroutable:
        issues.append(
            RefinementIssue(path=("routability", "requestedTrips"), field_code="INVARIANT_VIOLATED")
        )

    for vehicle_class, (req, rou, unr) in by_vehicle_class:
        if req != rou + unr:
            issues.append(
                RefinementIssue(
                    path=("routability", "byVehicleClass", vehicle_class, "requestedTrips"),
                    field_code="INVARIANT_VIOLATED",
                )
            )

    sums = [sum(counts[i] for _, counts in by_vehicle_class) for i in range(3)]
    for field, total, class_sum in zip(
        ("requestedTrips", "routedTrips", "unroutableTrips"), totals, sums, strict=True
    ):
        if total != class_sum:
            issues.append(
                RefinementIssue(path=("routability", field), field_code="INVARIANT_VIOLATED")
            )

    if trip_count != routed:
        issues.append(RefinementIssue(path=("tripCount",), field_code="INVARIANT_VIOLATED"))

    if assumptions_zone_set_revision_id != zone_set_revision_id:
        issues.append(
            RefinementIssue(
                path=("assumptions", "zoneSetRevisionId"), field_code="INVARIANT_VIOLATED"
            )
        )

    for role in _DEMAND_ARTIFACT_ROLES:
        if sum(1 for r in artifact_roles if r == role) != 1:
            issues.append(RefinementIssue(path=("artifacts",), field_code="INVARIANT_VIOLATED"))

    issues.extend(check_unique_artifact_s3_keys(s3_keys))
    return issues


def check_demand_switch(
    from_demand_revision_id: str, to_demand_revision_id: str
) -> list[RefinementIssue]:
    """RF-23: ``fromDemandRevisionId`` differs from ``toDemandRevisionId`` (24.30).

    The Python twin of the TS ``DemandSwitchSchema`` check. When the two are equal, reports
    the field code ``DEMAND_REVISION_UNCHANGED`` at ``/toDemandRevisionId``.
    """
    if from_demand_revision_id == to_demand_revision_id:
        return [
            RefinementIssue(path=("toDemandRevisionId",), field_code="DEMAND_REVISION_UNCHANGED")
        ]
    return []


def check_unique_stop_ids(stop_ids: Sequence[str], prefix: IssuePath = ()) -> list[RefinementIssue]:
    """RF-03: ``stopIds`` of an ``UPSERT_TRANSIT_ROUTE`` operation are unique (8.3).

    The Python twin of the TS ``UpsertTransitRouteSchema`` ``.superRefine``. Reports a
    ``DUPLICATE`` issue at ``…/stopIds/{k}`` of each stop that repeats an earlier one.
    ``prefix`` is the path of the operation: ``()`` for a standalone operation,
    ``("operations", j)`` when the operation sits inside a ``PatchSet`` and that model runs
    the per-operation check, matching the way Zod runs the refinement on the union element.
    """
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for index, stop_id in enumerate(stop_ids):
        if stop_id in seen:
            issues.append(RefinementIssue(path=(*prefix, "stopIds", index), field_code="DUPLICATE"))
        else:
            seen.add(stop_id)
    return issues


_FIRST_VERSION_ID = "v000001"


def _version_number(version_id: str) -> int:
    """The numeric part of a ``v`` plus 6-digit VersionId; the twin of ``compareVersionIds``."""
    return int(version_id[1:])


def check_scenario_version(
    version_id: str,
    parent_version_id: str | None,
    demand_revision_id: str,
    demand_switch_to: str | None,
) -> list[RefinementIssue]:
    """RF-04 and RF-24 for ``ScenarioVersion`` (4.2, 24.32).

    The Python twin of the TS ``ScenarioVersionSchema`` ``.superRefine``, in field order:

    - RF-04 (4.2): ``parentVersionId`` is ``None`` exactly for ``v000001``; otherwise it is
      present and numerically lower than ``versionId``. A null parent on a later version, a
      non-null parent on ``v000001``, or a parent not lower than the version, is one
      ``INVARIANT_VIOLATED`` at ``/parentVersionId``.
    - RF-24 (24.32): when a ``demandSwitch`` is present, its ``toDemandRevisionId`` equals
      the version's ``demandRevisionId``, else ``INVARIANT_VIOLATED`` at
      ``/demandSwitch/toDemandRevisionId``. ``demand_switch_to`` is ``None`` when the version
      has no ``demandSwitch``.

    The ``versionId``/``parentVersionId`` shapes are the base ``VersionId`` field, so a
    malformed value fails the base model before this runs (R-01).
    """
    issues: list[RefinementIssue] = []
    is_first_version = version_id == _FIRST_VERSION_ID
    if parent_version_id is None:
        if not is_first_version:
            issues.append(
                RefinementIssue(path=("parentVersionId",), field_code="INVARIANT_VIOLATED")
            )
    elif is_first_version or _version_number(parent_version_id) >= _version_number(version_id):
        issues.append(RefinementIssue(path=("parentVersionId",), field_code="INVARIANT_VIOLATED"))

    if demand_switch_to is not None and demand_switch_to != demand_revision_id:
        issues.append(
            RefinementIssue(
                path=("demandSwitch", "toDemandRevisionId"), field_code="INVARIANT_VIOLATED"
            )
        )
    return issues


def check_patch_set(operations: Sequence[Operation]) -> list[RefinementIssue]:
    """RF-01 and RF-02 for ``PatchSet`` (4.6, 4.8, 25.2).

    The Python twin of the TS ``PatchSetSchema`` ``.superRefine``, in TS order:

    - RF-01 (4.6): no two operations share an ``opId``; a repeat is a ``DUPLICATE`` at
      ``/operations/{j}/opId`` of the second occurrence;
    - RF-02 (4.8, 25.2): no two operations share an Operation_Target_Key; a repeat is an
      ``INVARIANT_VIOLATED`` at ``/operations/{j}`` with top code ``CONFLICTING_OPERATIONS``.
      The check calls ``operation_target_key``, so the conflict rule and the merge rule use
      one definition and cannot diverge.

    Each operation is the parsed operation model exposing wire-name keys through mapping
    access; the per-operation shape (including RF-03 on ``stopIds``) is checked by the
    operation models before this runs on the whole patch set.
    """
    issues: list[RefinementIssue] = []

    seen_op_ids: set[str] = set()
    for index, op in enumerate(operations):
        op_id = op["opId"]
        if op_id in seen_op_ids:
            issues.append(
                RefinementIssue(path=("operations", index, "opId"), field_code="DUPLICATE")
            )
        else:
            seen_op_ids.add(op_id)

    seen_targets: set[str] = set()
    for index, op in enumerate(operations):
        key = operation_target_key(op)
        if key in seen_targets:
            issues.append(
                RefinementIssue(
                    path=("operations", index),
                    field_code="INVARIANT_VIOLATED",
                    top_code="CONFLICTING_OPERATIONS",
                )
            )
        else:
            seen_targets.add(key)
    return issues


# --- Run, results, events, trajectories (Requirements 10, 11, 12) ----------

_DATA_LABELS = ("SIMULATED", "SYNTHETIC_DEMAND")
_RUN_TRANSITION_SET = frozenset(f"{a}\x00{b}" for a, b in RUN_TRANSITIONS)


def is_allowed_transition(from_status: str, to_status: str) -> bool:
    """True when ``from_status -> to_status`` is an allowed run transition (10.2).

    The Python twin of TS ``isAllowedTransition``. A pair outside ``RUN_TRANSITIONS``,
    including a self-transition and any edge out of a terminal state, is false.
    """
    return f"{from_status}\x00{to_status}" in _RUN_TRANSITION_SET


def check_run(
    status: str,
    has_result_manifest_s3_key: bool,
    has_run_fingerprint: bool,
    has_failure: bool,
) -> list[RefinementIssue]:
    """RF-07 for ``Run`` (10.3, 10.4).

    The Python twin of the TS ``RunSchema`` ``.superRefine``, in field order:

    - when ``status`` is ``SUCCEEDED``: ``resultManifestS3Key`` present
      (``/resultManifestS3Key``) and ``runFingerprint`` present (``/runFingerprint``);
    - ``failure`` present exactly when ``status`` is ``FAILED`` (``/failure``).

    Each mismatch is one ``INVARIANT_VIOLATED``.
    """
    issues: list[RefinementIssue] = []
    if status == "SUCCEEDED":
        if not has_result_manifest_s3_key:
            issues.append(
                RefinementIssue(path=("resultManifestS3Key",), field_code="INVARIANT_VIOLATED")
            )
        if not has_run_fingerprint:
            issues.append(
                RefinementIssue(path=("runFingerprint",), field_code="INVARIANT_VIOLATED")
            )
    if (status == "FAILED") != has_failure:
        issues.append(RefinementIssue(path=("failure",), field_code="INVARIANT_VIOLATED"))
    return issues


def _valid_s3_key(key: str) -> bool:
    return 1 <= len(key) <= MAX_S3_KEY_LENGTH


def check_result_manifest(
    status: str,
    labels: Sequence[str],
    trajectory_keys: Sequence[str],
    metrics_key: str | None,
    checksummed_keys: Sequence[str],
    edge_metrics_key: str | None = None,
    signal_state_keys: Sequence[str] | None = None,
) -> list[RefinementIssue]:
    """RF-08 for ``ResultManifest`` (10.8, 10.10); a present ``edgeMetricsKey`` and every
    ``signalStateKeys`` entry must also be checksummed on a SUCCEEDED manifest (X-02, DC-32,
    DC-44).

    The Python twin of the TS ``ResultManifestSchema`` ``.superRefine``, in field order:

    - ``labels`` contains both ``SIMULATED`` and ``SYNTHETIC_DEMAND`` (``/labels``);
    - ``trajectoryKeys`` has no duplicate (``/trajectoryKeys/{k}`` of the second);
    - when ``status`` is ``SUCCEEDED``: ``metricsKey`` present (``/metricsKey``),
      ``trajectoryKeys`` non-empty (``TOO_FEW_ITEMS`` at ``/trajectoryKeys``), and one
      ``artifactChecksums`` entry for the metrics key and each trajectory key
      (``/artifactChecksums``).

    The SUCCEEDED artifact-checksum check is guarded: it runs only when every required
    key and every checksummed key is a valid-length S3 key, so a key that is itself over
    its base bound is one base defect, not two (R-01), matching the TS guard.
    """
    issues: list[RefinementIssue] = []
    label_set = set(labels)
    if not all(label in label_set for label in _DATA_LABELS):
        issues.append(RefinementIssue(path=("labels",), field_code="INVARIANT_VIOLATED"))

    seen: set[str] = set()
    for index, key in enumerate(trajectory_keys):
        if key in seen:
            issues.append(RefinementIssue(path=("trajectoryKeys", index), field_code="DUPLICATE"))
        else:
            seen.add(key)

    if status != "SUCCEEDED":
        return issues

    if metrics_key is None:
        issues.append(RefinementIssue(path=("metricsKey",), field_code="INVARIANT_VIOLATED"))
    if len(trajectory_keys) == 0:
        issues.append(RefinementIssue(path=("trajectoryKeys",), field_code="TOO_FEW_ITEMS"))

    required = list(trajectory_keys)
    if metrics_key is not None:
        required.append(metrics_key)
    if edge_metrics_key is not None:
        required.append(edge_metrics_key)
    if signal_state_keys is not None:
        required.extend(signal_state_keys)
    keys_in_range = all(_valid_s3_key(k) for k in required) and all(
        _valid_s3_key(k) for k in checksummed_keys
    )
    if keys_in_range:
        checksummed = set(checksummed_keys)
        if any(key not in checksummed for key in required):
            issues.append(
                RefinementIssue(path=("artifactChecksums",), field_code="INVARIANT_VIOLATED")
            )
    return issues


def check_trajectory_chunks(
    chunks: Sequence[tuple[int, float, float]] | None,
    trajectory_key_count: int,
    duration_seconds: int,
) -> list[RefinementIssue]:
    """X-01 (DC-32): the Python twin of the TS ``refineTrajectoryChunks``.

    ``chunks`` holds ``(chunkIndex, startSimTimeSeconds, endSimTimeSeconds)`` per entry, or
    ``None`` when ``trajectoryChunks`` is absent (nothing to check). In order: one entry per
    trajectory key (``/trajectoryChunks``); ``chunkIndex`` is the 1-based position; start is
    before end; end is within the run duration (``OUT_OF_RANGE``); ranges are ordered and
    do not overlap (``/trajectoryChunks/{k}/startSimTimeSeconds``). Values outside their own
    numeric bound are left to the base bound (R-01).
    """
    if chunks is None:
        return []
    issues: list[RefinementIssue] = []
    if len(chunks) != trajectory_key_count:
        issues.append(RefinementIssue(path=("trajectoryChunks",), field_code="INVARIANT_VIOLATED"))
    duration_ok = MIN_RUN_DURATION_SECONDS <= duration_seconds <= MAX_RUN_DURATION_SECONDS
    previous_end: float | None = None
    for k, (chunk_index, start, end) in enumerate(chunks):
        if chunk_index != k + 1:
            issues.append(
                RefinementIssue(
                    path=("trajectoryChunks", k, "chunkIndex"), field_code="INVARIANT_VIOLATED"
                )
            )
        in_range = all(0 <= t <= MAX_SIM_TIME_SECONDS for t in (start, end))
        if not in_range:
            previous_end = None
            continue
        if start >= end:
            issues.append(
                RefinementIssue(
                    path=("trajectoryChunks", k, "endSimTimeSeconds"),
                    field_code="INVARIANT_VIOLATED",
                )
            )
        elif duration_ok and end > duration_seconds:
            issues.append(
                RefinementIssue(
                    path=("trajectoryChunks", k, "endSimTimeSeconds"), field_code="OUT_OF_RANGE"
                )
            )
        if previous_end is not None and start < previous_end:
            issues.append(
                RefinementIssue(
                    path=("trajectoryChunks", k, "startSimTimeSeconds"),
                    field_code="INVARIANT_VIOLATED",
                )
            )
        previous_end = end
    return issues


def check_signal_state_keys(
    keys: Sequence[str] | None,
    chunks: Sequence[tuple[int, float, float]] | None,
    duration_seconds: int,
) -> list[RefinementIssue]:
    """DC-44: the Python twin of the TS ``refineSignalStates``.

    ``keys`` is ``signalStateKeys`` and ``chunks`` holds ``(chunkIndex, startSeconds,
    endSeconds)`` per ``signalStateChunks`` entry; each is ``None`` when absent. In order: a
    repeated key is ``DUPLICATE`` at ``/signalStateKeys/{k}``; ``signalStateChunks`` needs one
    entry per key (``/signalStateChunks``); ``chunkIndex`` is the 1-based position; start is
    before end; end is within the run duration (``OUT_OF_RANGE``); ranges are ordered and do
    not overlap (``/signalStateChunks/{k}/startSeconds``). Values outside their own numeric
    bound are left to the base bound (R-01).
    """
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for index, key in enumerate(keys or ()):
        if key in seen:
            issues.append(RefinementIssue(path=("signalStateKeys", index), field_code="DUPLICATE"))
        else:
            seen.add(key)
    if chunks is None:
        return issues
    if keys is None or len(chunks) != len(keys):
        issues.append(RefinementIssue(path=("signalStateChunks",), field_code="INVARIANT_VIOLATED"))
    duration_ok = MIN_RUN_DURATION_SECONDS <= duration_seconds <= MAX_RUN_DURATION_SECONDS
    previous_end: float | None = None
    for k, (chunk_index, start, end) in enumerate(chunks):
        if chunk_index != k + 1:
            issues.append(
                RefinementIssue(
                    path=("signalStateChunks", k, "chunkIndex"), field_code="INVARIANT_VIOLATED"
                )
            )
        if not all(0 <= t <= MAX_SIM_TIME_SECONDS for t in (start, end)):
            previous_end = None
            continue
        if start >= end:
            issues.append(
                RefinementIssue(
                    path=("signalStateChunks", k, "endSeconds"), field_code="INVARIANT_VIOLATED"
                )
            )
        elif duration_ok and end > duration_seconds:
            issues.append(
                RefinementIssue(
                    path=("signalStateChunks", k, "endSeconds"), field_code="OUT_OF_RANGE"
                )
            )
        if previous_end is not None and start < previous_end:
            issues.append(
                RefinementIssue(
                    path=("signalStateChunks", k, "startSeconds"), field_code="INVARIANT_VIOLATED"
                )
            )
        previous_end = end
    return issues


def check_run_routability(
    totals: tuple[int, int, int],
    by_vehicle_class: Sequence[tuple[str, tuple[int, int, int]]],
    prefix: IssuePath = ("routability",),
) -> list[RefinementIssue]:
    """RF-25 balance of a run's ``routability`` (A-13), reported under ``prefix``.

    The Python twin of the TS ``refineRunRoutability``. ``totals`` and each
    ``by_vehicle_class`` entry hold ``(requestedTrips, routedTrips, unroutableTrips)``, the
    pairs in ``VehicleClass`` order:

    - the total balances ``requested = routed + unroutable`` (``<prefix>/requestedTrips``);
    - each per-class block balances (``<prefix>/byVehicleClass/<class>/requestedTrips``);
    - the totals equal the sum of the per-class blocks (``<prefix>/<count>``).
    """
    issues: list[RefinementIssue] = []
    requested, routed, unroutable = totals
    if requested != routed + unroutable:
        issues.append(
            RefinementIssue(path=(*prefix, "requestedTrips"), field_code="INVARIANT_VIOLATED")
        )
    for vehicle_class, (req, rou, unr) in by_vehicle_class:
        if req != rou + unr:
            issues.append(
                RefinementIssue(
                    path=(*prefix, "byVehicleClass", vehicle_class, "requestedTrips"),
                    field_code="INVARIANT_VIOLATED",
                )
            )
    sums = [sum(counts[i] for _, counts in by_vehicle_class) for i in range(3)]
    for field, total, class_sum in zip(
        ("requestedTrips", "routedTrips", "unroutableTrips"), totals, sums, strict=True
    ):
        if total != class_sum:
            issues.append(RefinementIssue(path=(*prefix, field), field_code="INVARIANT_VIOLATED"))
    return issues


_RUN_INPUT_ARTIFACT_ROLES = (
    "network",
    "networkManifest",
    "roads",
    "patchSet",
    "demandManifest",
    "vtypes",
    "routes",
)


def check_run_input_manifest(
    artifact_roles: Sequence[str], s3_keys: Sequence[str]
) -> list[RefinementIssue]:
    """RF-28 for ``RunInputManifest``: each role exactly once, ``s3Key`` unique.

    The Python twin of the TS ``RunInputManifestSchema`` ``.superRefine``: one
    ``INVARIANT_VIOLATED`` at ``/artifacts`` per role not present exactly once, then a
    ``DUPLICATE`` at ``/artifacts/{k}/s3Key`` per repeated key.
    """
    issues: list[RefinementIssue] = []
    for role in _RUN_INPUT_ARTIFACT_ROLES:
        if sum(1 for r in artifact_roles if r == role) != 1:
            issues.append(RefinementIssue(path=("artifacts",), field_code="INVARIANT_VIOLATED"))
    issues.extend(check_unique_artifact_s3_keys(s3_keys))
    return issues


def check_run_stage_event(from_status: str, to_status: str) -> list[RefinementIssue]:
    """RF-09 for the ``run.stage`` event (11.4).

    The Python twin of the TS ``RunStageEventSchema`` check: ``(fromStatus, toStatus)``
    must be in ``RUN_TRANSITIONS``, else one ``INVARIANT_VIOLATED`` at ``/toStatus``.
    """
    if not is_allowed_transition(from_status, to_status):
        return [RefinementIssue(path=("toStatus",), field_code="INVARIANT_VIOLATED")]
    return []


def check_run_completed_event(
    status: str, has_result_manifest_s3_key: bool, has_failure_category: bool
) -> list[RefinementIssue]:
    """RF-09 for the ``run.completed`` event (11.6).

    The Python twin of the TS ``RunCompletedEventSchema`` check, in field order:
    ``resultManifestS3Key`` present exactly when ``status`` is ``SUCCEEDED``
    (``/resultManifestS3Key``), and ``failureCategory`` present exactly when ``status``
    is ``FAILED`` (``/failureCategory``).
    """
    issues: list[RefinementIssue] = []
    if (status == "SUCCEEDED") != has_result_manifest_s3_key:
        issues.append(
            RefinementIssue(path=("resultManifestS3Key",), field_code="INVARIANT_VIOLATED")
        )
    if (status == "FAILED") != has_failure_category:
        issues.append(RefinementIssue(path=("failureCategory",), field_code="INVARIANT_VIOLATED"))
    return issues


def check_telemetry_sample(part: int, part_count: int) -> list[RefinementIssue]:
    """RF-41 for ``TelemetrySample`` (11.7, DC-45).

    The Python twin of the TS ``TelemetrySampleSchema`` ``.superRefine``: ``part`` must
    not exceed ``partCount``, else one ``INVARIANT_VIOLATED`` at ``/part``.
    """
    if part > part_count:
        return [RefinementIssue(path=("part",), field_code="INVARIANT_VIOLATED")]
    return []


_MAX_SIM_TIME_SECONDS_TRAJ = MAX_SIM_TIME_SECONDS


def _sim_time_in_range(n: float) -> bool:
    return isinstance(n, int | float) and 0 <= n <= _MAX_SIM_TIME_SECONDS_TRAJ


def check_trajectory_chunk(
    start_sim_time_seconds: float,
    end_sim_time_seconds: float,
    vehicles: Sequence[tuple[str, Sequence[float]]],
    max_frames: int,
) -> list[RefinementIssue]:
    """RF-10 for ``TrajectoryChunk`` (12.3, 12.4, 12.5).

    The Python twin of the TS ``TrajectoryChunkSchema`` ``.superRefine``. ``vehicles`` is
    the list of ``(vehicleId, frameTimes)`` in order, where ``frameTimes`` is each frame's
    time (item 0). ``max_frames`` is ``MAX_FRAMES_PER_TRAJECTORY_CHUNK``. Checks in field
    order:

    - ``start < end`` (``/endSimTimeSeconds``), guarded so an out-of-range endpoint is one
      base defect, not two (R-01);
    - each frame time within ``[start, end]`` (``/vehicles/{v}/frames/{f}/0``), skipping a
      frame whose time is out of its own numeric bound;
    - frame times strictly increasing per vehicle (same path, the first offending frame);
    - total frame count at most ``max_frames`` (``/vehicles``);
    - ``vehicleId`` unique across the chunk (``/vehicles``).

    Each per-vehicle track reports at most one in-range/monotonicity issue, so a single
    defect maps to a single issue.
    """
    issues: list[RefinementIssue] = []
    window_bounds_ok = _sim_time_in_range(start_sim_time_seconds) and _sim_time_in_range(
        end_sim_time_seconds
    )
    window_ordered = window_bounds_ok and start_sim_time_seconds < end_sim_time_seconds
    if window_bounds_ok and not window_ordered:
        issues.append(RefinementIssue(path=("endSimTimeSeconds",), field_code="INVARIANT_VIOLATED"))

    total_frames = 0
    for v, (_vehicle_id, frame_times) in enumerate(vehicles):
        total_frames += len(frame_times)
        if not window_ordered:
            continue
        previous_time: float | None = None
        for f, time in enumerate(frame_times):
            if not _sim_time_in_range(time):
                continue
            if time < start_sim_time_seconds or time > end_sim_time_seconds:
                issues.append(
                    RefinementIssue(path=("vehicles", v, "frames", f, 0), field_code="OUT_OF_RANGE")
                )
                break
            if previous_time is not None and time <= previous_time:
                issues.append(
                    RefinementIssue(
                        path=("vehicles", v, "frames", f, 0), field_code="INVARIANT_VIOLATED"
                    )
                )
                break
            previous_time = time

    if total_frames > max_frames:
        issues.append(RefinementIssue(path=("vehicles",), field_code="TOO_MANY_ITEMS"))

    seen: set[str] = set()
    for vehicle_id, _frame_times in vehicles:
        if vehicle_id in seen:
            issues.append(RefinementIssue(path=("vehicles",), field_code="DUPLICATE"))
            break
        seen.add(vehicle_id)
    return issues


# --- SignalStateChunk (3d-sumo-scene Requirement 5, DC-44) -----------------
def check_signal_state_chunk(
    start_seconds: float,
    end_seconds: float,
    signals: Sequence[tuple[str, int, str, Sequence[tuple[float, str]]]],
) -> list[RefinementIssue]:
    """Requirements 5.2 and 5.3 for ``SignalStateChunk``.

    The Python twin of the TS ``SignalStateChunkSchema`` ``.superRefine``. ``signals`` holds
    ``(tlsId, linkCount, initial, changes)`` per Signal_Change_List, each change a
    ``(t, state)`` pair. Checks in field order: ``start < end`` (``/endSeconds``); per signal
    a repeated ``tlsId`` is ``DUPLICATE`` at ``/signals/{i}/tlsId``; ``initial`` and each
    change state have ``linkCount`` characters (``INVARIANT_VIOLATED``) and a change state
    differs from the one before it; each ``t`` is inside ``(start, end]`` (``OUT_OF_RANGE``)
    and strictly increasing (``INVARIANT_VIOLATED``). A value already outside its own bound
    is left to the base bound (R-01).
    """
    issues: list[RefinementIssue] = []
    window_bounds_ok = _sim_time_in_range(start_seconds) and _sim_time_in_range(end_seconds)
    window_ordered = window_bounds_ok and start_seconds < end_seconds
    if window_bounds_ok and not window_ordered:
        issues.append(RefinementIssue(path=("endSeconds",), field_code="INVARIANT_VIOLATED"))
    seen: set[str] = set()
    for s, (tls_id, link_count, initial, changes) in enumerate(signals):
        if tls_id in seen:
            issues.append(RefinementIssue(path=("signals", s, "tlsId"), field_code="DUPLICATE"))
        else:
            seen.add(tls_id)
        if not 1 <= link_count <= MAX_TLS_LINK_COUNT:
            continue
        if len(initial) != link_count:
            issues.append(
                RefinementIssue(path=("signals", s, "initial"), field_code="INVARIANT_VIOLATED")
            )
        previous_t: float | None = None
        previous_state = initial
        for c, (t, state) in enumerate(changes):
            if len(state) != link_count or state == previous_state:
                issues.append(
                    RefinementIssue(
                        path=("signals", s, "changes", c, "state"),
                        field_code="INVARIANT_VIOLATED",
                    )
                )
            previous_state = state
            if not window_ordered or not _sim_time_in_range(t):
                continue
            if t <= start_seconds or t > end_seconds:
                issues.append(
                    RefinementIssue(
                        path=("signals", s, "changes", c, "t"), field_code="OUT_OF_RANGE"
                    )
                )
            elif previous_t is not None and t <= previous_t:
                issues.append(
                    RefinementIssue(
                        path=("signals", s, "changes", c, "t"), field_code="INVARIANT_VIOLATED"
                    )
                )
            previous_t = t
    return issues


# --- Comparison (Requirements 5, 13) ---------------------------------------


def _normalize_zero(value: float) -> float:
    """``-0`` counts as ``0`` (DC-15), so the exact sign of ``delta`` is stable."""
    return 0.0 if value == 0 else value


def _expected_outcome(delta: float, better_direction: str) -> str:
    """The expected ``outcome`` for a ``delta`` and its ``betterDirection`` (13.9, DC-15)."""
    d = _normalize_zero(delta)
    if d == 0:
        return "UNCHANGED"
    if (d < 0 and better_direction == "LOWER") or (d > 0 and better_direction == "HIGHER"):
        return "IMPROVED"
    return "REGRESSED"


def _delta_tolerance(baseline: float) -> float:
    """The absolute tolerance for a delta against ``candidate - baseline`` (RF-06)."""
    return DELTA_RELATIVE_TOLERANCE * max(1, abs(baseline))


def check_comparison_result(
    comparable: bool,
    comparison_kind: str,
    baseline_run_id: str,
    comparison_run_ids: Sequence[str],
    mismatch_run_ids: Sequence[str],
    deltas: Sequence[tuple[str, str, str, float, float, float, float | None, str, str, str | None]],
    disclosure_run_ids: Sequence[str],
    provenance: Sequence[tuple[str, str]],
    demand_total_run_ids: Sequence[str] | None,
) -> list[RefinementIssue]:
    """RF-05, RF-06, RF-29, RF-30, RF-31 and RF-32 for ``ComparisonResult``.

    The Python twin of the TS ``ComparisonResultSchema`` ``.superRefine``, in
    refinement-register order. The arguments carry only what each rule reads:

    - ``deltas`` holds one tuple per delta,
      ``(candidateRunId, metric, unit, baseline, candidate, delta, deltaPercent,
      betterDirection, outcome, deltaPercentReason)`` in order (the reason is ``None`` when
      absent; CR-04, DC-31);
    - ``mismatch_run_ids`` the ``runId`` of each mismatch in order;
    - ``disclosure_run_ids`` the ``runId`` of each disclosure in order;
    - ``provenance`` one ``(runId, role)`` pair per entry in order;
    - ``demand_total_run_ids`` the ``runId`` of each demand-totals entry, or ``None`` when
      ``demandTotals`` is absent.

    Each rule emits the same path and field code as the TS side (RF-05 at
    ``/deltas``, ``/mismatches``, ``/comparisonRunIds/{k}``, ``/deltas/{k}/candidateRunId``,
    ``/mismatches/{k}/runId``; RF-06 at ``/deltas/{k}/delta``, ``/deltaPercent``, ``/unit``;
    RF-29 at ``/disclosures/{k}/runId``; RF-30 at ``/provenance/{k}`` or ``/provenance``;
    RF-31 at ``/demandTotals`` or ``/demandTotals/{k}/runId``; RF-32 at
    ``/deltas/{k}/betterDirection`` and ``/deltas/{k}/outcome``). Lengths and shapes are the
    base model's job and run first (R-01).
    """
    issues: list[RefinementIssue] = []
    comparison_run_id_set = set(comparison_run_ids)

    # --- RF-05 (5.4-5.7, 13.5) --------------------------------------------
    if comparable:
        if len(mismatch_run_ids) > 0:
            issues.append(RefinementIssue(path=("mismatches",), field_code="INVARIANT_VIOLATED"))
    else:
        if len(deltas) > 0:
            issues.append(RefinementIssue(path=("deltas",), field_code="INVARIANT_VIOLATED"))
        if len(mismatch_run_ids) == 0:
            issues.append(RefinementIssue(path=("mismatches",), field_code="INVARIANT_VIOLATED"))

    seen_run_ids: set[str] = set()
    for index, run_id in enumerate(comparison_run_ids):
        if run_id == baseline_run_id:
            issues.append(
                RefinementIssue(path=("comparisonRunIds", index), field_code="INVARIANT_VIOLATED")
            )
        elif run_id in seen_run_ids:
            issues.append(RefinementIssue(path=("comparisonRunIds", index), field_code="DUPLICATE"))
        else:
            seen_run_ids.add(run_id)

    for index, delta in enumerate(deltas):
        if delta[0] not in comparison_run_id_set:
            issues.append(
                RefinementIssue(
                    path=("deltas", index, "candidateRunId"), field_code="INVARIANT_VIOLATED"
                )
            )

    for index, run_id in enumerate(mismatch_run_ids):
        if run_id not in comparison_run_id_set:
            issues.append(
                RefinementIssue(
                    path=("mismatches", index, "runId"), field_code="INVARIANT_VIOLATED"
                )
            )

    # --- RF-06 (13.2-13.4) and RF-32 (13.8, 13.9), per delta ---------------
    for index, (
        _candidate_run_id,
        metric,
        unit,
        baseline,
        candidate,
        delta_value,
        delta_percent,
        better_direction,
        outcome,
        delta_percent_reason,
    ) in enumerate(deltas):
        tolerance = _delta_tolerance(baseline)
        if abs(delta_value - (candidate - baseline)) > tolerance:
            issues.append(
                RefinementIssue(path=("deltas", index, "delta"), field_code="INVARIANT_VIOLATED")
            )

        # RF-06 + CR-04 (DC-31): deltaPercent is null iff the baseline is 0 or the percentage
        # is not representable (non-finite or beyond MAX_DELTA_PERCENT). The reason, when
        # present, says which, and only with a null percent.
        percent_path = ("deltas", index, "deltaPercent")
        reason_path = ("deltas", index, "deltaPercentReason")
        if delta_percent is not None:
            if delta_percent_reason is not None:
                issues.append(RefinementIssue(path=reason_path, field_code="INVARIANT_VIOLATED"))
            if baseline == 0:
                issues.append(RefinementIssue(path=percent_path, field_code="INVARIANT_VIOLATED"))
            else:
                expected_percent = (delta_value / baseline) * 100
                percent_tolerance = tolerance * 100
                if abs(delta_percent - expected_percent) > percent_tolerance:
                    issues.append(
                        RefinementIssue(path=percent_path, field_code="INVARIANT_VIOLATED")
                    )
        elif baseline == 0:
            if delta_percent_reason is not None and delta_percent_reason != "ZERO_BASELINE":
                issues.append(RefinementIssue(path=reason_path, field_code="INVARIANT_VIOLATED"))
        else:
            try:
                expected_percent = (delta_value / baseline) * 100
            except OverflowError:
                expected_percent = math.inf
            representable = math.isfinite(expected_percent) and (
                abs(expected_percent) <= MAX_DELTA_PERCENT
            )
            if delta_percent_reason != "OUT_OF_RANGE":
                issues.append(
                    RefinementIssue(
                        path=percent_path if delta_percent_reason is None else reason_path,
                        field_code="INVARIANT_VIOLATED",
                    )
                )
            elif representable:
                issues.append(RefinementIssue(path=percent_path, field_code="INVARIANT_VIOLATED"))
        # RF-06: unit equals METRIC_UNITS[metric].
        if unit != METRIC_UNITS.get(metric):
            issues.append(
                RefinementIssue(path=("deltas", index, "unit"), field_code="INVARIANT_VIOLATED")
            )

        # RF-32: betterDirection equals BETTER_DIRECTION[metric].
        expected_direction = BETTER_DIRECTION.get(metric)
        if better_direction != expected_direction:
            issues.append(
                RefinementIssue(
                    path=("deltas", index, "betterDirection"), field_code="INVARIANT_VIOLATED"
                )
            )

        # RF-32: outcome follows the exact sign of delta (-0 counts as 0, DC-15).
        if expected_direction is not None and outcome != _expected_outcome(
            delta_value, expected_direction
        ):
            issues.append(
                RefinementIssue(path=("deltas", index, "outcome"), field_code="INVARIANT_VIOLATED")
            )

    # --- RF-29 (5.10) ------------------------------------------------------
    for index, run_id in enumerate(disclosure_run_ids):
        if run_id not in comparison_run_id_set:
            issues.append(
                RefinementIssue(
                    path=("disclosures", index, "runId"), field_code="INVARIANT_VIOLATED"
                )
            )

    # --- RF-30 (5.13) ------------------------------------------------------
    baseline_seen = False
    candidates_seen: set[str] = set()
    provenance_failed_at = -1
    for index, (run_id, role) in enumerate(provenance):
        if role == "BASELINE":
            if baseline_seen or run_id != baseline_run_id:
                provenance_failed_at = index
                break
            baseline_seen = True
        else:
            if run_id not in comparison_run_id_set or run_id in candidates_seen:
                provenance_failed_at = index
                break
            candidates_seen.add(run_id)
    if provenance_failed_at >= 0:
        issues.append(
            RefinementIssue(
                path=("provenance", provenance_failed_at), field_code="INVARIANT_VIOLATED"
            )
        )
    elif not baseline_seen or len(candidates_seen) != len(comparison_run_id_set):
        issues.append(RefinementIssue(path=("provenance",), field_code="INVARIANT_VIOLATED"))

    # --- RF-31 (5.15) ------------------------------------------------------
    is_demand = comparison_kind == "DEMAND"
    if is_demand and demand_total_run_ids is None:
        issues.append(RefinementIssue(path=("demandTotals",), field_code="REQUIRED"))
    elif not is_demand and demand_total_run_ids is not None:
        issues.append(RefinementIssue(path=("demandTotals",), field_code="INVARIANT_VIOLATED"))
    elif demand_total_run_ids is not None:
        provenance_run_ids = {run_id for run_id, _role in provenance}
        seen_demand: set[str] = set()
        demand_run_ids_match = True
        for index, run_id in enumerate(demand_total_run_ids):
            if run_id in seen_demand or run_id not in provenance_run_ids:
                issues.append(
                    RefinementIssue(
                        path=("demandTotals", index, "runId"), field_code="INVARIANT_VIOLATED"
                    )
                )
                demand_run_ids_match = False
            else:
                seen_demand.add(run_id)
        if demand_run_ids_match and len(seen_demand) != len(provenance_run_ids):
            issues.append(RefinementIssue(path=("demandTotals",), field_code="INVARIANT_VIOLATED"))

    return issues


# --- Planning (Requirement 14) ---------------------------------------------


def check_planning_proposal(
    candidate_ids: Sequence[str],
    candidate_operations: Sequence[Sequence[Operation]],
    *,
    origin: str | None = None,
    has_goal: bool = True,
    candidate_validated: Sequence[bool] = (),
) -> list[RefinementIssue]:
    """RF-14 for ``PlanningProposal`` (14.5, 14.6).

    The Python twin of the TS ``PlanningProposalSchema`` ``.superRefine``, in TS order:

    - RF-14 (14.5): ``candidateId`` is unique across the proposal; a repeat is a
      ``DUPLICATE`` at ``/candidates/{c}/candidateId`` of the second occurrence;
    - RF-14 (14.6): inside each candidate RF-01 (unique ``opId``) and RF-02 (no shared
      Operation_Target_Key) hold, so a candidate's operations would pass the ``PatchSet``
      rules of Requirement 4 criteria 5 to 8. A duplicate ``opId`` is a ``DUPLICATE`` at
      ``/candidates/{c}/operations/{j}/opId``; a shared target key is an
      ``INVARIANT_VIOLATED`` at ``/candidates/{c}/operations/{j}`` with top code
      ``CONFLICTING_OPERATIONS``. RF-02 calls ``operation_target_key``, so the conflict
      rule and the merge rule share one definition.

    RF-03 (unique ``stopIds`` on an ``UPSERT_TRANSIT_ROUTE``) is enforced by the operation
    member models before this runs, as in ``check_patch_set``. ``candidate_operations`` is
    the list of per-candidate operation lists, each operation exposing wire-name keys
    through mapping access.

    RF-14b (DC-55, 17.10), last: ``goal`` is present exactly when ``origin`` is absent or
    ``PLANNING_REQUEST``, so ``HELPER_CHAT`` with a goal, or any other origin without one, is an
    ``INVARIANT_VIOLATED`` at ``/goal``; a ``HELPER_CHAT`` proposal without exactly one
    candidate that is validated is an ``INVARIANT_VIOLATED`` at ``/candidates``.
    ``candidate_validated`` holds each candidate's ``validated`` flag.
    """
    issues: list[RefinementIssue] = []

    seen_candidate_ids: set[str] = set()
    for c, candidate_id in enumerate(candidate_ids):
        if candidate_id in seen_candidate_ids:
            issues.append(
                RefinementIssue(path=("candidates", c, "candidateId"), field_code="DUPLICATE")
            )
        else:
            seen_candidate_ids.add(candidate_id)

    for c, operations in enumerate(candidate_operations):
        seen_op_ids: set[str] = set()
        for j, op in enumerate(operations):
            op_id = op["opId"]
            if op_id in seen_op_ids:
                issues.append(
                    RefinementIssue(
                        path=("candidates", c, "operations", j, "opId"), field_code="DUPLICATE"
                    )
                )
            else:
                seen_op_ids.add(op_id)

        seen_targets: set[str] = set()
        for j, op in enumerate(operations):
            key = operation_target_key(op)
            if key in seen_targets:
                issues.append(
                    RefinementIssue(
                        path=("candidates", c, "operations", j),
                        field_code="INVARIANT_VIOLATED",
                        top_code="CONFLICTING_OPERATIONS",
                    )
                )
            else:
                seen_targets.add(key)
    is_helper_chat = origin == "HELPER_CHAT"
    if is_helper_chat == has_goal:
        issues.append(RefinementIssue(path=("goal",), field_code="INVARIANT_VIOLATED"))
    if is_helper_chat and (len(candidate_validated) != 1 or candidate_validated[0] is not True):
        issues.append(RefinementIssue(path=("candidates",), field_code="INVARIANT_VIOLATED"))
    return issues


# --- AI evaluation report (Requirement 15) ---------------------------------


def check_evaluation_report(
    comparable: bool,
    baseline_run_id: str,
    comparison_run_ids: Sequence[str],
    findings: Sequence[tuple[str, str, float, float, float, str, Sequence[str]]],
    limitations: Sequence[str],
    *,
    finding_outcomes: Sequence[str | None] | None = None,
    comparison_id: str | None = None,
    numeric_deltas_ref: str | None = None,
    scenario_version_run_ids: Sequence[str] | None = None,
) -> list[RefinementIssue]:
    """RF-06 (findings) and RF-13 for ``EvaluationReport`` (13.2-13.4, 15.2-15.4).

    DC-33 adds four optional couplings, passed by keyword: ``finding_outcomes`` (one entry
    per finding, ``None`` when absent) must follow the delta sign (``/findings/{k}/outcome``);
    ``numeric_deltas_ref`` must equal ``comparison_id`` (``/numericDeltasRef``);
    ``scenario_version_run_ids`` (``None`` when the field is absent) must hold each run of
    the baseline and the comparison runs exactly once (``DUPLICATE`` or
    ``INVARIANT_VIOLATED`` at ``/scenarioVersionIds/{k}/runId``, ``INVARIANT_VIOLATED`` at
    ``/scenarioVersionIds`` when a run is missing).

    The Python twin of the TS ``EvaluationReportSchema`` ``.superRefine``, in
    refinement-register order. ``findings`` holds one tuple per finding,
    ``(metric, candidateRunId, baseline, candidate, delta, unit, evidenceRunIds)``
    in report order.

    - RF-06 per finding: ``delta`` equals ``candidate - baseline`` within
      ``DELTA_RELATIVE_TOLERANCE * max(1, |baseline|)`` (``/findings/{k}/delta``),
      and ``unit`` equals ``METRIC_UNITS[metric]`` (``/findings/{k}/unit``). A
      finding has no ``deltaPercent``, so only the ``delta`` and ``unit`` parts of
      RF-06 apply (15.2).
    - RF-13: ``comparable`` false ⇒ ``findings`` empty (``/findings``); each
      finding's ``candidateRunId`` is a candidate (``/findings/{k}/candidateRunId``)
      and its ``evidenceRunIds`` holds the baseline and candidate runs
      (``/findings/{k}/evidenceRunIds``); at least one ``limitations`` entry starts
      with ``SYNTHETIC_DEMAND_LIMITATION`` (``/limitations``, 15.4 as amended).

    Each mismatch is one ``INVARIANT_VIOLATED``. Lengths and shapes are the base
    model's job and run first (R-01).
    """
    issues: list[RefinementIssue] = []
    comparison_run_id_set = set(comparison_run_ids)

    # --- RF-06 (13.2-13.4) per finding -------------------------------------
    for index, (
        metric,
        _candidate_run_id,
        baseline,
        candidate,
        delta_value,
        unit,
        _evidence,
    ) in enumerate(findings):
        tolerance = DELTA_RELATIVE_TOLERANCE * max(1, abs(baseline))
        if abs(delta_value - (candidate - baseline)) > tolerance:
            issues.append(
                RefinementIssue(path=("findings", index, "delta"), field_code="INVARIANT_VIOLATED")
            )
        if unit != METRIC_UNITS.get(metric):
            issues.append(
                RefinementIssue(path=("findings", index, "unit"), field_code="INVARIANT_VIOLATED")
            )

        # DC-33: a present outcome follows the exact sign of the delta.
        outcome = None if finding_outcomes is None else finding_outcomes[index]
        better = BETTER_DIRECTION.get(metric)
        if (
            outcome is not None
            and better is not None
            and outcome != _expected_outcome(delta_value, better)
        ):
            issues.append(
                RefinementIssue(
                    path=("findings", index, "outcome"), field_code="INVARIANT_VIOLATED"
                )
            )
    # --- DC-33 couplings ---------------------------------------------------
    if numeric_deltas_ref is not None and numeric_deltas_ref != comparison_id:
        issues.append(RefinementIssue(path=("numericDeltasRef",), field_code="INVARIANT_VIOLATED"))
    if scenario_version_run_ids is not None:
        expected_runs = {baseline_run_id, *comparison_run_ids}
        seen_runs: set[str] = set()
        for index, run_id in enumerate(scenario_version_run_ids):
            if run_id in seen_runs:
                issues.append(
                    RefinementIssue(
                        path=("scenarioVersionIds", index, "runId"), field_code="DUPLICATE"
                    )
                )
            else:
                seen_runs.add(run_id)
                if run_id not in expected_runs:
                    issues.append(
                        RefinementIssue(
                            path=("scenarioVersionIds", index, "runId"),
                            field_code="INVARIANT_VIOLATED",
                        )
                    )
        if not expected_runs <= seen_runs:
            issues.append(
                RefinementIssue(path=("scenarioVersionIds",), field_code="INVARIANT_VIOLATED")
            )
    # --- RF-13 (15.2-15.4) -------------------------------------------------
    if not comparable and len(findings) > 0:
        issues.append(RefinementIssue(path=("findings",), field_code="INVARIANT_VIOLATED"))

    for index, (
        _metric,
        candidate_run_id,
        _baseline,
        _candidate,
        _delta,
        _unit,
        evidence,
    ) in enumerate(findings):
        if candidate_run_id not in comparison_run_id_set:
            issues.append(
                RefinementIssue(
                    path=("findings", index, "candidateRunId"), field_code="INVARIANT_VIOLATED"
                )
            )
        evidence_set = set(evidence)
        if baseline_run_id not in evidence_set or candidate_run_id not in evidence_set:
            issues.append(
                RefinementIssue(
                    path=("findings", index, "evidenceRunIds"), field_code="INVARIANT_VIOLATED"
                )
            )

    # The prefix check runs only when every entry is a non-empty string within its
    # own length bound; an entry that fails its base shape is one base defect, not
    # a second issue here (R-01).
    limitations_well_formed = all(
        isinstance(entry, str) and 1 <= len(entry) <= MAX_TEXT_ITEM_LENGTH for entry in limitations
    )
    if limitations_well_formed and not any(
        entry.startswith(SYNTHETIC_DEMAND_LIMITATION) for entry in limitations
    ):
        issues.append(RefinementIssue(path=("limitations",), field_code="INVARIANT_VIOLATED"))

    return issues


# --- AI evaluation report list (Requirement 27) ----------------------------


def check_evaluation_report_list(request_ids: Sequence[str]) -> list[RefinementIssue]:
    """RF-35 for ``EvaluationReportList`` (27.6).

    The Python twin of the TS ``EvaluationReportListSchema`` ``.superRefine``: the
    ``items[].requestId`` values are unique across the page. ``request_ids`` is the list of
    each item's ``requestId`` in order; a repeat is a ``DUPLICATE`` at
    ``/items/{k}/requestId`` of the second occurrence.
    """
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for index, request_id in enumerate(request_ids):
        if request_id in seen:
            issues.append(
                RefinementIssue(path=("items", index, "requestId"), field_code="DUPLICATE")
            )
        else:
            seen.add(request_id)
    return issues


# --- AI request contracts (DC-33) ------------------------------------------


def check_create_evaluation_request(
    has_comparison_id: bool, has_baseline_run_id: bool, has_comparison_run_ids: bool
) -> list[RefinementIssue]:
    """``CreateEvaluationRequest``: exactly one of ``comparisonId`` or the complete pair.

    The Python twin of the TS ``CreateEvaluationRequestSchema`` ``.superRefine``. Both forms,
    or neither, is one ``INVARIANT_VIOLATED`` at ``/comparisonId``; half of the pair is one at
    the missing half (``/comparisonRunIds`` or ``/baselineRunId``).
    """
    if has_comparison_id and (has_baseline_run_id or has_comparison_run_ids):
        return [RefinementIssue(path=("comparisonId",), field_code="INVARIANT_VIOLATED")]
    if not has_comparison_id and not has_baseline_run_id and not has_comparison_run_ids:
        return [RefinementIssue(path=("comparisonId",), field_code="INVARIANT_VIOLATED")]
    if not has_comparison_id and has_baseline_run_id != has_comparison_run_ids:
        missing = "comparisonRunIds" if has_baseline_run_id else "baselineRunId"
        return [RefinementIssue(path=(missing,), field_code="INVARIANT_VIOLATED")]
    return []


def check_evaluation_request_view(
    status: str,
    has_report: bool,
    has_failure: bool,
    has_insufficient_runs: bool,
    has_message: bool,
    has_suggested_action: bool,
) -> list[RefinementIssue]:
    """Status couplings of ``EvaluationRequestView`` (DC-33), in field order.

    ``report`` is present exactly when ``status`` is ``SUCCEEDED``, ``failure`` exactly when
    ``FAILED``, and ``insufficientRuns``, ``message`` and ``suggestedAction`` exactly when
    ``INSUFFICIENT_DATA``. Each violation is one ``INVARIANT_VIOLATED`` at that field.
    """
    issues: list[RefinementIssue] = []
    insufficient = status == "INSUFFICIENT_DATA"
    for field, present, expected in (
        ("report", has_report, status == "SUCCEEDED"),
        ("failure", has_failure, status == "FAILED"),
        ("insufficientRuns", has_insufficient_runs, insufficient),
        ("message", has_message, insufficient),
        ("suggestedAction", has_suggested_action, insufficient),
    ):
        if present != expected:
            issues.append(RefinementIssue(path=(field,), field_code="INVARIANT_VIOLATED"))
    return issues


def check_planning_request_view(
    status: str, has_proposal: bool, has_failure: bool
) -> list[RefinementIssue]:
    """Status couplings of ``PlanningRequestView`` (DC-33): ``proposal`` exactly when
    ``SUCCEEDED`` and ``failure`` exactly when ``FAILED``."""
    issues: list[RefinementIssue] = []
    if has_proposal != (status == "SUCCEEDED"):
        issues.append(RefinementIssue(path=("proposal",), field_code="INVARIANT_VIOLATED"))
    if has_failure != (status == "FAILED"):
        issues.append(RefinementIssue(path=("failure",), field_code="INVARIANT_VIOLATED"))
    return issues


# --- Project deletion record (Requirement 26) ------------------------------


def check_project_deletion_record(
    status: str,
    started_at: str,
    finished_at: str | None,
    has_deleted_object_count: bool,
    has_deleted_item_count: bool,
    expires_at: int | None,
    failure_code: str | None,
    failure_retryable: bool | None,
) -> list[RefinementIssue]:
    """RF-33, RF-34 and RF-15 for ``ProjectDeletionRecord`` (26.5, 26.7-26.11).

    The Python twin of the TS ``ProjectDeletionRecordSchema`` ``.superRefine``. Each check
    emits at most one issue, so a record that breaks several rules reports one issue per
    broken rule and the reported path set does not depend on check order (DC-20).

    RF-33 (26.7, 26.8, 26.9), three independent checks:

    - (a) ``finishedAt`` absent when ``DELETING``, present when ``DELETED`` or ``FAILED``
      (``/finishedAt``; ``INVARIANT_VIOLATED`` when present under ``DELETING``, ``REQUIRED``
      when absent under a finished status);
    - (b) walking ``deletedObjectCount``, ``deletedItemCount``, ``expiresAt`` in that order,
      when ``DELETED`` the first absent field fails with ``REQUIRED``, otherwise the first
      present field fails with ``INVARIANT_VIOLATED`` (that field's path);
    - (c) ``failure`` present exactly when ``FAILED`` (``/failure``; ``REQUIRED`` when
      absent under ``FAILED``, ``INVARIANT_VIOLATED`` when present otherwise).

    RF-34 (26.10, 26.11), in epoch milliseconds, not string comparison:

    - (a) when ``finishedAt`` is present, its epoch milliseconds are at or after
      ``startedAt``'s; equal times pass (``/finishedAt``, ``INVARIANT_VIOLATED``);
    - (b) for a ``DELETED`` record with ``finishedAt`` and ``expiresAt`` present,
      ``expiresAt`` equals ``project_deletion_expires_at(finishedAt)`` (``/expiresAt``,
      ``INVARIANT_VIOLATED``). Both sides use the same integer arithmetic.

    RF-15 (26.5): when a ``failure`` is present, ``failure.retryable`` equals
    ``ERROR_CODE_TABLE[code].retryable`` (``/failure/retryable``).

    ``finished_at`` is ``None`` when the record omits it; ``expires_at``, ``failure_code``
    and ``failure_retryable`` are ``None`` when their field is absent. ``started_at`` and
    ``finished_at`` already matched the UtcTimestamp pattern through the base model, so the
    internal unchecked time helpers are used (R-01).
    """
    issues: list[RefinementIssue] = []
    is_deleting = status == "DELETING"
    is_deleted = status == "DELETED"
    is_failed = status == "FAILED"

    # (a) RF-33 finishedAt coupling.
    has_finished_at = finished_at is not None
    if is_deleting:
        if has_finished_at:
            issues.append(RefinementIssue(path=("finishedAt",), field_code="INVARIANT_VIOLATED"))
    elif not has_finished_at:
        issues.append(RefinementIssue(path=("finishedAt",), field_code="REQUIRED"))

    # (b) RF-33 counts/expiry coupling: first failing field only.
    count_fields = (
        ("deletedObjectCount", has_deleted_object_count),
        ("deletedItemCount", has_deleted_item_count),
        ("expiresAt", expires_at is not None),
    )
    for field, present in count_fields:
        if is_deleted and not present:
            issues.append(RefinementIssue(path=(field,), field_code="REQUIRED"))
            break
        if not is_deleted and present:
            issues.append(RefinementIssue(path=(field,), field_code="INVARIANT_VIOLATED"))
            break

    # (c) RF-33 failure coupling.
    has_failure = failure_code is not None
    if is_failed != has_failure:
        field_code = "REQUIRED" if is_failed else "INVARIANT_VIOLATED"
        issues.append(RefinementIssue(path=("failure",), field_code=field_code))

    # RF-34 time arithmetic.
    if finished_at is not None:
        finished_millis = _epoch_millis_of_valid_timestamp(finished_at)
        started_millis = _epoch_millis_of_valid_timestamp(started_at)
        if finished_millis < started_millis:
            issues.append(RefinementIssue(path=("finishedAt",), field_code="INVARIANT_VIOLATED"))
        if is_deleted and expires_at is not None:
            if expires_at != _expires_at_of_valid_timestamp(finished_at):
                issues.append(RefinementIssue(path=("expiresAt",), field_code="INVARIANT_VIOLATED"))

    # RF-15 failure.retryable against the error code table.
    if failure_code is not None and failure_retryable is not None:
        issues.extend(
            check_retryable(failure_code, failure_retryable, path=("failure", "retryable"))
        )
    return issues


# --- EdgeMetrics (3d-playback A-01, DC-31) ---------------------------------
def check_edge_metrics(edge_ids: Sequence[str]) -> list[RefinementIssue]:
    """Unique ``items[].edgeId`` for ``EdgeMetrics``.

    The Python twin of the TS ``EdgeMetricsSchema`` ``.superRefine``: a repeated ``edgeId``
    is a ``DUPLICATE`` at ``/items/{k}/edgeId`` of the second occurrence.
    """
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for index, edge_id in enumerate(edge_ids):
        if edge_id in seen:
            issues.append(RefinementIssue(path=("items", index, "edgeId"), field_code="DUPLICATE"))
        else:
            seen.add(edge_id)
    return issues


# --- NetworkGeometry (contracts-network-geometry, DC-41) -------------------
def check_network_geometry(
    lane_ids: Sequence[str],
    connections: Sequence[tuple[str, str | None, int | None]],
    junctions: Sequence[tuple[str, bool, str | None]],
) -> list[RefinementIssue]:
    """Uniqueness and coupling rules of ``NetworkGeometry``.

    The Python twin of the TS ``NetworkGeometrySchema`` ``.superRefine``, in the same order:
    a repeated ``lanes[].laneId``, ``connections[].id`` or ``junctions[].junctionId`` is a
    ``DUPLICATE`` at the later occurrence; a connection with exactly one of ``tlsId`` and
    ``tlsLinkIndex`` is ``INVARIANT_VIOLATED`` at ``/connections/{k}/tlsId``; a junction whose
    ``signalized`` differs from ``tlsId is not None`` is ``INVARIANT_VIOLATED`` at
    ``/junctions/{k}/signalized``.

    ``connections`` holds ``(id, tls_id, tls_link_index)``; ``junctions`` holds
    ``(junction_id, signalized, tls_id)``.
    """
    issues: list[RefinementIssue] = []
    for collection, field, ids in (
        ("lanes", "laneId", lane_ids),
        ("connections", "id", [c[0] for c in connections]),
        ("junctions", "junctionId", [j[0] for j in junctions]),
    ):
        seen: set[str] = set()
        for index, item_id in enumerate(ids):
            if item_id in seen:
                issues.append(
                    RefinementIssue(path=(collection, index, field), field_code="DUPLICATE")
                )
            else:
                seen.add(item_id)
    for index, (_, tls_id, tls_link_index) in enumerate(connections):
        if (tls_id is None) != (tls_link_index is None):
            issues.append(
                RefinementIssue(
                    path=("connections", index, "tlsId"), field_code="INVARIANT_VIOLATED"
                )
            )
    for index, (_, signalized, tls_id) in enumerate(junctions):
        if signalized != (tls_id is not None):
            issues.append(
                RefinementIssue(
                    path=("junctions", index, "signalized"), field_code="INVARIANT_VIOLATED"
                )
            )
    return issues


def check_origin(
    origin: str | None,
    has_assumptions_version: bool,
    created_by: str | None = None,
) -> list[RefinementIssue]:
    """RF-37 for every D-15 carrier (DC-43): the twin of the TS ``refineOrigin``.

    ``origin`` is ``None`` when absent, which means ``USER``. A ``DEFAULT`` carrier has an
    ``assumptionsVersion`` (``INVARIANT_VIOLATED`` at ``/assumptionsVersion`` when missing) and,
    when ``created_by`` is given (the carrier has a ``createdBy``), ``SYSTEM_ACTOR_ID`` as
    ``createdBy`` (``/createdBy`` otherwise). A carrier that is not ``DEFAULT`` has neither:
    an ``assumptionsVersion`` or the system actor on it is one ``INVARIANT_VIOLATED`` at
    ``/origin``, the field that has to change.
    """
    issues: list[RefinementIssue] = []
    if origin == "DEFAULT":
        if not has_assumptions_version:
            issues.append(
                RefinementIssue(path=("assumptionsVersion",), field_code="INVARIANT_VIOLATED")
            )
        if created_by is not None and created_by != SYSTEM_ACTOR_ID:
            issues.append(RefinementIssue(path=("createdBy",), field_code="INVARIANT_VIOLATED"))
    elif has_assumptions_version or (created_by is not None and created_by == SYSTEM_ACTOR_ID):
        issues.append(RefinementIssue(path=("origin",), field_code="INVARIANT_VIOLATED"))
    return issues


def check_default_profile(
    passenger_share: float,
    truck_share: float,
    used_gateway_edges: int,
    excluded_gateway_edges: int,
    gateway_edge_count: int,
    prefix: IssuePath = (),
    motorcycle_share: float | None = None,
) -> list[RefinementIssue]:
    """RF-38: the twin of the TS ``DefaultProfileSchema`` ``.superRefine``, in field order.

    The ``passenger``, ``truck`` and optional ``motorcycle`` (absent is 0) shares sum to 1 within
    ``SLICE_SHARE_SUM_TOLERANCE``
    (``/vehicleClassSplit``), and ``gatewayCapacities`` length plus ``excludedGatewayEdges``
    equals ``gatewayEdgeCount`` (``/gatewayEdgeCount``). ``prefix`` is the path of the profile
    inside the refined model (``("assumptions", "defaultProfile")`` on a manifest).
    """
    issues: list[RefinementIssue] = []
    if (
        abs(passenger_share + truck_share + (motorcycle_share or 0.0) - 1)
        > SLICE_SHARE_SUM_TOLERANCE
    ):
        issues.append(
            RefinementIssue(path=(*prefix, "vehicleClassSplit"), field_code="INVARIANT_VIOLATED")
        )
    if used_gateway_edges + excluded_gateway_edges != gateway_edge_count:
        issues.append(
            RefinementIssue(path=(*prefix, "gatewayEdgeCount"), field_code="INVARIANT_VIOLATED")
        )
    return issues


def assumptions_version_at_least_1_1_0(version: str) -> bool:
    """True when ``default-demand-MAJOR.MINOR.PATCH`` is 1.1.0 or later (numeric compare)."""
    match = re.fullmatch(r"default-demand-([0-9]+)\.([0-9]+)\.([0-9]+)", version)
    if match is None:
        return False
    major, minor = int(match.group(1)), int(match.group(2))
    return major > 1 or (major == 1 and minor >= 1)


def check_default_profile_motorcycle_version(
    assumptions_version: str | None,
    has_motorcycle_share: bool,
    has_motorcycle_rate: bool,
) -> list[RefinementIssue]:
    """RF-38 (DC-44 addendum): motorcycle fields need assumptions version 1.1.0 or later.

    Skipped when the version is absent (``check_default_demand_origin`` reports that).
    """
    issues: list[RefinementIssue] = []
    if assumptions_version is None or assumptions_version_at_least_1_1_0(assumptions_version):
        return issues
    base = ("assumptions", "defaultProfile")
    if has_motorcycle_share:
        issues.append(
            RefinementIssue(
                path=(*base, "vehicleClassSplit", "motorcycle"), field_code="INVARIANT_VIOLATED"
            )
        )
    if has_motorcycle_rate:
        issues.append(
            RefinementIssue(
                path=(*base, "motorcycleVehiclesPerHour"), field_code="INVARIANT_VIOLATED"
            )
        )
    return issues


def check_default_demand_manifest_profile(
    origin: str | None, has_default_profile: bool
) -> list[RefinementIssue]:
    """RF-38: ``assumptions.defaultProfile`` is present exactly when ``origin`` is ``DEFAULT``."""
    if (origin == "DEFAULT") != has_default_profile:
        return [
            RefinementIssue(path=("assumptions", "defaultProfile"), field_code="INVARIANT_VIOLATED")
        ]
    return []


def check_default_demand_inputs(
    internal_zone_id: str,
    gateways: Sequence[tuple[str, str]],
) -> list[RefinementIssue]:
    """RF-39: the twin of the TS ``DefaultDemandInputsSchema`` ``.superRefine``.

    ``gateways`` is the list of ``(edgeId, zoneId)`` pairs in order. A repeated ``edgeId`` is a
    ``DUPLICATE`` at ``/gatewayEdges/{k}/edgeId`` of the later one; a gateway whose zone is the
    internal zone is an ``INVARIANT_VIOLATED`` at ``/gatewayEdges/{k}/zoneId``. Per item, the
    duplicate check comes first, as in TS.
    """
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for index, (edge_id, zone_id) in enumerate(gateways):
        if edge_id in seen:
            issues.append(
                RefinementIssue(path=("gatewayEdges", index, "edgeId"), field_code="DUPLICATE")
            )
        else:
            seen.add(edge_id)
        if zone_id == internal_zone_id:
            issues.append(
                RefinementIssue(
                    path=("gatewayEdges", index, "zoneId"), field_code="INVARIANT_VIOLATED"
                )
            )
    return issues


def check_default_demand(
    status: str,
    has_zone_set_revision_id: bool,
    has_demand_revision_id: bool,
    failure_code: str | None,
    failure_retryable: bool | None,
    prefix: IssuePath = (),
) -> list[RefinementIssue]:
    """RF-40: the twin of the TS ``DefaultDemandSchema`` ``.superRefine``, in field order.

    When ``status`` is ``READY`` both revision IDs are present (``/zoneSetRevisionId`` then
    ``/demandRevisionId``); ``failure`` is present exactly when ``status`` is ``FAILED``
    (``/failure``); and ``failure.retryable`` matches the error code table
    (``/failure/retryable``, RF-15). ``prefix`` is the path of the object inside the refined
    model (``("defaultDemand",)`` on a study area).
    """
    issues: list[RefinementIssue] = []
    if status == "READY":
        if not has_zone_set_revision_id:
            issues.append(
                RefinementIssue(
                    path=(*prefix, "zoneSetRevisionId"), field_code="INVARIANT_VIOLATED"
                )
            )
        if not has_demand_revision_id:
            issues.append(
                RefinementIssue(path=(*prefix, "demandRevisionId"), field_code="INVARIANT_VIOLATED")
            )
    if (status == "FAILED") != (failure_code is not None):
        issues.append(RefinementIssue(path=(*prefix, "failure"), field_code="INVARIANT_VIOLATED"))
    if failure_code is not None and failure_retryable is not None:
        issues.extend(
            check_retryable(failure_code, failure_retryable, path=(*prefix, "failure", "retryable"))
        )
    return issues


# --- SidewalksFeatureCollection (sidewalk-geometry proposal C-1, DC-46) ---------------

_HOSTED_RULE = (
    "sidewalk",
    "LineString",
    "sw:",
    ("side", "hostEdgeId", "osmWayIds", "offsetMeters"),
    ("highwayClass",),
)
# source -> (kind, geometry type, id prefix, required properties, optional properties).
# The twin of the TS ``SIDEWALK_SOURCE_RULES`` table.
_SIDEWALK_SOURCE_RULES: dict[str, tuple[str, str, str, tuple[str, ...], tuple[str, ...]]] = {
    "DERIVED_OFFSET": _HOSTED_RULE,
    "OSM_SIDEWALK_TAG": _HOSTED_RULE,
    "OSM_FOOTWAY": ("sidewalk", "LineString", "fw:", ("osmWayIds",), ("highwayClass",)),
    "OSM_NODE": ("crossing", "Point", "cr:", ("osmNodeId",), ("crossing",)),
}
# The properties the table governs, in the order issues are reported (wire names).
_GOVERNED_SIDEWALK_PROPERTIES = (
    "side",
    "hostEdgeId",
    "osmWayIds",
    "offsetMeters",
    "highwayClass",
    "osmNodeId",
    "crossing",
)


def check_sidewalks_feature(
    *,
    feature_id: str,
    geometry_type: str,
    kind: str,
    source: str,
    present: Mapping[str, bool],
    osm_way_ids_length: int,
    prefix: IssuePath = (),
) -> list[RefinementIssue]:
    """what each ``source`` of a sidewalk feature requires and forbids.

    The Python twin of the TS ``checkSidewalksFeature``. ``present`` maps each governed wire
    property name to whether the feature sets it. ``prefix`` is the path of the feature, for
    example ``("features", k)``. Checks, in TS order:

    - ``kind`` agrees with ``source`` (a crossing comes only from ``OSM_NODE``), else one
      ``INVARIANT_VIOLATED`` at ``properties/source`` and nothing more for this feature;
    - the geometry type, then the ``id`` prefix, agree with the source (``INVARIANT_VIOLATED``);
    - per governed property: a required one that is absent is ``REQUIRED`` (a footway whose
      ``osmWayIds`` is empty is ``TOO_FEW_ITEMS``), and a present one the source does not list
      is ``INVARIANT_VIOLATED``.
    """
    rule = _SIDEWALK_SOURCE_RULES.get(source)
    if rule is None:
        return []
    rule_kind, rule_geometry, rule_prefix, required, optional = rule
    if rule_kind != kind:
        return [
            RefinementIssue(path=(*prefix, "properties", "source"), field_code="INVARIANT_VIOLATED")
        ]
    issues: list[RefinementIssue] = []
    if geometry_type != rule_geometry:
        issues.append(
            RefinementIssue(path=(*prefix, "geometry", "type"), field_code="INVARIANT_VIOLATED")
        )
    if not feature_id.startswith(rule_prefix):
        issues.append(RefinementIssue(path=(*prefix, "id"), field_code="INVARIANT_VIOLATED"))
    for name in _GOVERNED_SIDEWALK_PROPERTIES:
        is_present = present.get(name, False)
        path = (*prefix, "properties", name)
        if name in required:
            if not is_present:
                issues.append(RefinementIssue(path=path, field_code="REQUIRED"))
            elif source == "OSM_FOOTWAY" and name == "osmWayIds" and osm_way_ids_length == 0:
                issues.append(RefinementIssue(path=path, field_code="TOO_FEW_ITEMS"))
        elif is_present and name not in optional:
            issues.append(RefinementIssue(path=path, field_code="INVARIANT_VIOLATED"))
    return issues


_EMPTY_OSM_REFS_RULE_MINOR = 1
_ONE_X_VERSION = re.compile(r"^1\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$")


def check_id_mapping_stops(
    *, schema_version: str, stops: Sequence[tuple[int, bool]]
) -> list[RefinementIssue]:
    """In an ``IdMapping`` at 1.1.0 or later, a stop with no OSM reference needs a ``catalogRef``.

    The Python twin of the TS ``checkIdMappingStops`` (DC-48). ``stops`` holds, per stop, the
    pair ``(osm_ref_count, has_catalog_ref)``. A 1.0.x document is exempt: 1.0.x writers emitted
    ``osmRefs: []`` for a stop whose id is not an OSM id. One ``REQUIRED`` per
    offending stop, at ``transitStops/{k}/catalogRef``.
    """
    match = _ONE_X_VERSION.match(schema_version)
    if match is None or int(match.group(1)) < _EMPTY_OSM_REFS_RULE_MINOR:
        return []
    return [
        RefinementIssue(path=("transitStops", index, "catalogRef"), field_code="REQUIRED")
        for index, (ref_count, has_catalog_ref) in enumerate(stops)
        if ref_count == 0 and not has_catalog_ref
    ]


# --- AI Helper chat and memory (DC-49) ----------------------------------------
def check_helper_chat_request(
    has_selected_network_feature: bool,
    has_network_revision_id: bool,
    has_scenario_version_id: bool = False,
    has_scenario_id: bool = False,
    has_run_id: bool = False,
    has_playback: bool = False,
    has_selected_signal: bool = False,
    has_focus: bool = False,
    has_selected_zone_feature: bool = False,
    has_zone_set_revision_id: bool = False,
) -> list[RefinementIssue]:
    """``HelperChatRequest``: a selected edge or junction needs a ``networkRevisionId``.
    The Python twin of the TS ``HelperChatRequestSchema`` ``.superRefine``. An edge or
    junction ID is meaningless without its network revision, so a non-empty
    ``selectedEdgeIds`` or ``selectedJunctionIds`` without one is one ``INVARIANT_VIOLATED``
    at ``/networkRevisionId``. A ``scenarioVersionId`` or a ``runId`` without a ``scenarioId``
    is one ``INVARIANT_VIOLATED`` at ``/scenarioId`` (DC-51, DC-52). A ``context.playback``
    without a ``runId`` is one ``INVARIANT_VIOLATED`` at ``/runId`` (DC-52). A non-empty
    ``selectedZoneIds`` or ``selectedDesireLines`` without a ``zoneSetRevisionId`` is one
    ``INVARIANT_VIOLATED`` at ``/zoneSetRevisionId`` (DC-58).
    """
    issues: list[RefinementIssue] = []
    selects = has_selected_network_feature or has_selected_signal or has_focus
    if selects and not has_network_revision_id:
        issues.append(RefinementIssue(path=("networkRevisionId",), field_code="INVARIANT_VIOLATED"))
    if has_selected_zone_feature and not has_zone_set_revision_id:
        issues.append(RefinementIssue(path=("zoneSetRevisionId",), field_code="INVARIANT_VIOLATED"))
    if (has_scenario_version_id or has_run_id) and not has_scenario_id:
        issues.append(RefinementIssue(path=("scenarioId",), field_code="INVARIANT_VIOLATED"))
    if has_playback and not has_run_id:
        issues.append(RefinementIssue(path=("runId",), field_code="INVARIANT_VIOLATED"))
    return issues


def check_at_most_one_action(
    action_types: Sequence[str], action_type: str | Collection[str]
) -> list[RefinementIssue]:
    """``HelperChatResponse`` and ``HelperAgentChatResponse`` (DC-55): at most one ``uiActions``
    entry of ``action_type`` (``reviewScenarioProposal`` or ``proposeScenarioEdit``). The Python
    twin of the TS ``checkAtMostOne``: each entry after the first is one ``INVARIANT_VIOLATED``
    at ``/uiActions/{i}``. ``action_type`` may be a collection of types that share one limit
    (``delegateToPlanning`` and ``delegateToEvaluation``, spin-agent-delegation).
    """
    types = {action_type} if isinstance(action_type, str) else set(action_type)
    issues: list[RefinementIssue] = []
    seen = False
    for i, candidate_type in enumerate(action_types):
        if candidate_type not in types:
            continue
        if seen:
            issues.append(RefinementIssue(path=("uiActions", i), field_code="INVARIANT_VIOLATED"))
        seen = True
    return issues


def check_helper_focus_bounds(
    bounds: tuple[float, float, float, float], max_span_degrees: float
) -> list[RefinementIssue]:
    """``HelperMapFocus.bounds`` (DC-53): ``west < east``, ``south < north`` and a span of at
    most ``max_span_degrees`` on each axis. The Python twin of the TS
    ``HelperFocusBoundsSchema`` ``.superRefine``: one ``INVARIANT_VIOLATED`` at ``()``, which
    the caller prefixes with the path of the bounds.
    """
    west, south, east, north = bounds
    if (
        west < east
        and south < north
        and east - west <= max_span_degrees
        and (north - south <= max_span_degrees)
    ):
        return []
    return [RefinementIssue(path=(), field_code="INVARIANT_VIOLATED")]


def check_helper_desire_lines(pairs: Sequence[tuple[str, str]]) -> list[RefinementIssue]:
    """``HelperDesireLine`` (DC-58): ``originZoneId`` and ``destinationZoneId`` differ. The
    Python twin of the TS ``HelperDesireLineSchema`` ``.superRefine``: one
    ``INVARIANT_VIOLATED`` at ``(i,)`` per pair with equal IDs, which the caller prefixes with
    the path of the list.
    """
    return [
        RefinementIssue(path=(i,), field_code="INVARIANT_VIOLATED")
        for i, (origin, destination) in enumerate(pairs)
        if origin == destination
    ]


def check_helper_memory_clear_request(scope: str, has_record_ids: bool) -> list[RefinementIssue]:
    """``HelperMemoryClearRequest``: ``recordIds`` exactly when ``scope`` is ``SELECTED``.
    The Python twin of the TS ``HelperMemoryClearRequestSchema`` ``.superRefine``: one
    ``INVARIANT_VIOLATED`` at ``/recordIds``.
    """
    if has_record_ids != (scope == "SELECTED"):
        return [RefinementIssue(path=("recordIds",), field_code="INVARIANT_VIOLATED")]
    return []


# --- Recommendations (spin-agent-delegation, DC-57) -----------------------------


def check_recommendation_target(kind: str, has_cross_streets: bool) -> list[RefinementIssue]:
    """``RecommendationTarget``: ``crossStreets`` applies to a ``ROAD_SEGMENT`` only.

    The Python twin of the TS ``RecommendationTargetSchema`` ``.superRefine``: one
    ``INVARIANT_VIOLATED`` at ``/crossStreets``.
    """
    if has_cross_streets and kind != "ROAD_SEGMENT":
        return [RefinementIssue(path=("crossStreets",), field_code="INVARIANT_VIOLATED")]
    return []


def check_recommendation(source_agent: str, run_ids: Sequence[str]) -> list[RefinementIssue]:
    """``Recommendation``: no duplicate run IDs and no runs on a ``planning`` record.

    The Python twin of the TS ``RecommendationSchema`` ``.superRefine``: ``DUPLICATE`` at
    ``/runIds/{i}`` of each repeated run, and one ``INVARIANT_VIOLATED`` at ``/runIds`` for a
    ``planning`` record that lists runs.
    """
    issues: list[RefinementIssue] = []
    seen: set[str] = set()
    for i, run_id in enumerate(run_ids):
        if run_id in seen:
            issues.append(RefinementIssue(path=("runIds", i), field_code="DUPLICATE"))
        seen.add(run_id)
    if source_agent == "planning" and len(run_ids) > 0:
        issues.append(RefinementIssue(path=("runIds",), field_code="INVARIANT_VIOLATED"))
    return issues
