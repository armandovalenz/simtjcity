"""Refinements (RF-nn) as pure functions (design "Refinement register").

Each function is the Python twin of one Zod ``.superRefine`` and returns the issues it
finds, in check order, with the same paths and field codes as the TS side. Paths are
relative to the model the refinement runs on; Pydantic prefixes the enclosing location
when that model is nested. The public models in ``models.py`` call these functions from
``@model_validator(mode="after")`` and raise every issue at once.

No I/O, clock or environment access. Contract families add their RF-nn functions here as
they land.
"""

from collections.abc import Sequence
from dataclasses import dataclass

from simtj_contracts._generated.constants import (
    ERROR_CODE_TABLE,
    MAX_EMAIL_LOCAL_PART_LENGTH,
    MAX_S3_KEY_LENGTH,
    MAX_SIM_TIME_SECONDS,
    RUN_TRANSITIONS,
    SERVICE_REGION_BBOX_WGS84,
)
from simtj_contracts.operation_target import Operation, operation_target_key

type IssuePath = tuple[str | int, ...]


@dataclass(frozen=True, slots=True)
class RefinementIssue:
    """One refinement issue: path relative to the refined model, field code, optional top code."""

    path: IssuePath
    field_code: str
    top_code: str | None = None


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
    - ``failure`` is present exactly when ``status`` is ``FAILED``.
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
) -> list[RefinementIssue]:
    """RF-08 for ``ResultManifest`` (10.8, 10.10).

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
