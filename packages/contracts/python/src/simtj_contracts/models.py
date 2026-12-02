"""Public Contract models (design "Public Python models").

Each generated class in ``_generated/models.py`` whose Contract has refinements is
subclassed here under the same name, with one ``@model_validator(mode="after")`` that calls
the pure checks in ``refinements.py`` and hands every issue to ``raise_refinement_issues``.
Classes without refinements are re-exported unchanged. ``CONTRACT_MODELS`` maps each
registered Contract name to its public class for ``parse_contract``.

The pattern, as ``ErrorEnvelope`` below uses it::

    class ErrorEnvelope(_gen.ErrorEnvelope):
        @model_validator(mode="after")
        def _refine(self) -> Self:
            raise_refinement_issues(
                type(self).__name__, refinements.check_retryable(self.code, self.retryable)
            )
            return self

``model_validate_json`` routes through ``load_json`` on every model, through the
``ContractModel`` base (R-11).
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import Annotated, Any, Self

from pydantic import BaseModel, Field, RootModel, ValidationError, model_validator
from pydantic_core import InitErrorDetails, PydanticCustomError

try:  # pydantic >= 2.11 exposes the MISSING sentinel used by the generated models.
    from pydantic import MISSING
except ImportError:  # pragma: no cover - pinned pydantic exports MISSING
    from pydantic_core import PydanticUndefined as MISSING  # type: ignore[attr-defined,assignment]

from simtj_contracts import refinements
from simtj_contracts._generated import models as _gen
from simtj_contracts._generated.constants import (
    MAX_FRAMES_PER_TRAJECTORY_CHUNK as _MAX_FRAMES_PER_TRAJECTORY_CHUNK,
)
from simtj_contracts._generated.constants import (
    MAX_HELPER_FOCUS_SPAN_DEGREES as _MAX_HELPER_FOCUS_SPAN_DEGREES,
)
from simtj_contracts.refinements import RefinementIssue
from simtj_contracts.validation import REFINEMENT_ERROR_TYPE, field_error_message


def raise_refinement_issues(title: str, issues: Sequence[RefinementIssue]) -> None:
    """Raises one ``ValidationError`` holding every issue; does nothing when there are none.

    Each line error has type ``contract_refinement``, ``loc`` = the issue path, and ``ctx``
    with ``field_code`` and optional ``top_code``, which ``to_contract_issues`` reads. The
    message is the fixed template of the field code, and no input value is attached.
    """
    if not issues:
        return
    line_errors: list[InitErrorDetails] = []
    for issue in issues:
        ctx: dict[str, str] = {"field_code": issue.field_code}
        if issue.top_code is not None:
            ctx["top_code"] = issue.top_code
        line_errors.append(
            InitErrorDetails(
                type=PydanticCustomError(
                    REFINEMENT_ERROR_TYPE, field_error_message(issue.field_code), ctx
                ),
                loc=issue.path,
                input=None,
            )
        )
    raise ValidationError.from_exception_data(title, line_errors)


# ---------------------------------------------------------------------------
# Errors (Requirement 6)
# ---------------------------------------------------------------------------

# No refinements: re-exported unchanged.
FieldError = _gen.FieldError


class ErrorEnvelope(_gen.ErrorEnvelope):
    """``ErrorEnvelope`` with RF-15: ``retryable`` equals the error code table (6.3)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__, refinements.check_retryable(self.code, self.retryable)
        )
        return self


# ---------------------------------------------------------------------------
# Access control (Requirement 23)
# ---------------------------------------------------------------------------

# No refinements: re-exported unchanged. ``ProjectMembership`` carries no role,
# email or display name, and rejects any undeclared property (23.9, 23.33).
ProjectMembership = _gen.ProjectMembership
ChangeRoleRequest = _gen.ChangeRoleRequest
ProjectMemberView = _gen.ProjectMemberView
ProjectMemberListResponse = _gen.ProjectMemberListResponse
ProjectPage = _gen.ProjectPage


class AllowlistUser(_gen.AllowlistUser):
    """``AllowlistUser`` with RF-26: the email local part is at most 64 characters (23.27)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, refinements.check_email_local_part(self.email))
        return self


class AllowlistUserPage(_gen.AllowlistUserPage):
    """``AllowlistUserPage`` with RF-26 applied to every item (23.27).

    Reports ``TOO_LONG`` at ``/items/{k}/email``, the path the TS ``AllowlistUserSchema``
    refinement reports inside the page.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues = [
            issue
            for index, item in enumerate(self.items)
            for issue in refinements.check_email_local_part(item.email, ("items", index, "email"))
        ]
        raise_refinement_issues(type(self).__name__, issues)
        return self


class CreateAllowlistUserRequest(_gen.CreateAllowlistUserRequest):
    """``CreateAllowlistUserRequest`` with RF-26: the email local part is at most 64 (23.27)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, refinements.check_email_local_part(self.email))
        return self


class CreateMembershipRequest(_gen.CreateMembershipRequest):
    """``CreateMembershipRequest`` with RF-36: exactly one of ``userSub`` and ``email`` (22.2).

    An absent key is the ``MISSING`` sentinel."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_exactly_one_member_identifier(
                has_user_sub=self.user_sub is not MISSING,
                has_email=self.email is not MISSING,
            ),
        )
        return self


# ---------------------------------------------------------------------------
# geospatial-persistence gaps X-03 and X-06 (DC-25)
# ---------------------------------------------------------------------------
# No refinements: re-exported unchanged. The page and query contracts, the request
# bodies, the API views and the three network artifact documents.
class CreateStudyAreaRequest(_gen.CreateStudyAreaRequest):
    """``CreateStudyAreaRequest`` with RF-11: ``boundary`` is a Polygon with closed rings (1.8)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_polygon(self.boundary.coordinates, ("boundary",)),
        )
        return self


class FixtureBoundaryResponse(_gen.FixtureBoundaryResponse):
    """``FixtureBoundaryResponse`` with RF-11 and RF-11b: ``fixtureBoundary`` is an
    Axis_Aligned_Box (1.14)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_axis_aligned_box(
                self.fixture_boundary.coordinates, ("fixtureBoundary",)
            ),
        )
        return self


CreateScenarioRequest = _gen.CreateScenarioRequest
ApproveCandidateRequest = _gen.ApproveCandidateRequest
PresignedArtifact = _gen.PresignedArtifact
PageQuery = _gen.PageQuery
ZoneSetQuery = _gen.ZoneSetQuery
ConversionSettings = _gen.ConversionSettings
TransitStopCatalogManifest = _gen.TransitStopCatalogManifest
TransitStopCatalogStops = _gen.TransitStopCatalogStops


class IdMapping(_gen.IdMapping):
    """``IdMapping`` with the empty-``osmRefs`` rule (DC-48).

    From schemaVersion 1.1.0, a transit stop with no OSM reference must carry a ``catalogRef``.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues = refinements.check_id_mapping_stops(
            schema_version=self.schema_version,
            stops=[(len(stop.osm_refs), _present(stop.catalog_ref)) for stop in self.transit_stops],
        )
        raise_refinement_issues(type(self).__name__, issues)
        return self


FeatureIndex = _gen.FeatureIndex


# ---------------------------------------------------------------------------
# Project, study area, network (Requirement 9)
# ---------------------------------------------------------------------------

# No refinements: re-exported unchanged. `Project.deleting` is optional with no
# default; an absent value means "not deleting", read through
# ``is_project_deleting`` (26.12, DC-18). ``CreateProjectRequest`` holds only
# ``name`` and rejects any other property (1.8, 26.13).
Project = _gen.Project
CreateProjectRequest = _gen.CreateProjectRequest


class ProjectDeletionRecord(_gen.ProjectDeletionRecord):
    """``ProjectDeletionRecord`` with RF-33 (status coupling), RF-34 (time arithmetic) and
    RF-15 (``failure.retryable``). ``status`` is the generated enum, so an unknown status
    fails the base model before this runs. An absent ``finishedAt``, count, ``expiresAt`` or
    ``failure`` is the ``MISSING`` sentinel."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        failure = self.failure
        has_failure = failure is not MISSING and failure is not None
        finished_at = self.finished_at
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_project_deletion_record(
                status=self.status,
                started_at=self.started_at,
                finished_at=None if finished_at is MISSING else finished_at,
                has_deleted_object_count=self.deleted_object_count is not MISSING,
                has_deleted_item_count=self.deleted_item_count is not MISSING,
                expires_at=None if self.expires_at is MISSING else self.expires_at,
                failure_code=failure.code if has_failure else None,
                failure_retryable=failure.retryable if has_failure else None,
            ),
        )
        return self


class StudyArea(_gen.StudyArea):
    """``StudyArea`` with RF-12: service region, bbox-equals-extent and status couplings."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _study_area_issues(self, ()))
        return self


# No refinements: re-exported unchanged. ``ArtifactEntry`` and ``NetworkIdIndex``
# carry only field-level rules; the enum, bound and shape checks of the base
# model cover them. The generated class for the inlined artifact object is named
# ``Artifact`` after the ``artifacts`` property; it is re-exported as
# ``ArtifactEntry`` to match the TS Contract name.
ArtifactEntry = _gen.Artifact
NetworkIdIndex = _gen.NetworkIdIndex


class NetworkRevisionManifest(_gen.NetworkRevisionManifest):
    """``NetworkRevisionManifest`` with RF-28: ``artifacts[].s3Key`` is unique (3.2, 9.4).

    ``source.license`` is fixed to ``ODbL-1.0`` by the generated ``Literal`` (9.3), so a
    wrong license fails the base model before this runs.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_unique_artifact_s3_keys([a.s3_key for a in self.artifacts]),
        )
        return self


# ---------------------------------------------------------------------------
# Zones (Requirement 24)
# ---------------------------------------------------------------------------


class Zone(_gen.Zone):
    """``Zone`` with RF-16: INTERNAL ⇒ no gateways; SURROUNDING ⇒ source/sink ⊆ gateways."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        p = self.properties
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_zone_properties(
                kind=p.kind,
                gateway_edge_ids=p.gateway_edge_ids,
                source_edge_ids=p.source_edge_ids,
                sink_edge_ids=p.sink_edge_ids,
            ),
        )
        return self


class ZoneInput(_gen.ZoneInput):
    """``ZoneInput`` with RF-16; its properties omit the two derived edge lists (24.6)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        p = self.properties
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_zone_properties(
                kind=p.kind,
                gateway_edge_ids=p.gateway_edge_ids,
                source_edge_ids=None,
                sink_edge_ids=None,
            ),
        )
        return self


class ZoneSet(_gen.ZoneSet):
    """``ZoneSet`` with RF-16 per feature and RF-17 across features.

    The generated ``features`` items are the plain structural class, so this validator runs
    the per-feature RF-16 check itself (prefixing ``/features/{k}``), matching the way the
    TS ``ZoneSchema`` refinement runs on every feature. RF-17 makes ``zoneId`` and ``name``
    unique. The ``MAX_ZONES`` cap is the base ``features`` bound, mapped by
    ``FIELD_CODE_RULES`` to ``TOO_MANY_ZONES`` (24.11).
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues: list[RefinementIssue] = []
        for index, feature in enumerate(self.features):
            p = feature.properties
            issues.extend(
                refinements.check_zone_properties(
                    kind=p.kind,
                    gateway_edge_ids=p.gateway_edge_ids,
                    source_edge_ids=p.source_edge_ids,
                    sink_edge_ids=p.sink_edge_ids,
                    prefix=("features", index),
                )
            )
        issues.extend(
            refinements.check_unique_zone_identity(
                [(f.properties.zone_id, f.properties.name) for f in self.features],
                prefix=("features",),
            )
        )
        raise_refinement_issues(type(self).__name__, issues)
        return self


class CreateZoneSetRequest(_gen.CreateZoneSetRequest):
    """``CreateZoneSetRequest`` with RF-16 per ZoneInput feature and RF-17 across features.

    The nested features are ZoneInputs, so RF-16 runs without the derived source/sink
    lists. Paths are prefixed ``/zones/features/{k}`` (24.9).
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        features = self.zones.features
        issues: list[RefinementIssue] = []
        for index, feature in enumerate(features):
            p = feature.properties
            issues.extend(
                refinements.check_zone_properties(
                    kind=p.kind,
                    gateway_edge_ids=p.gateway_edge_ids,
                    source_edge_ids=None,
                    sink_edge_ids=None,
                    prefix=("zones", "features", index),
                )
            )
        issues.extend(
            refinements.check_unique_zone_identity(
                [(f.properties.zone_id, f.properties.name) for f in features],
                prefix=("zones", "features"),
            )
        )
        raise_refinement_issues(type(self).__name__, issues)
        return self


def _origin_issues(
    model: Any, *, with_created_by: bool, prefix: tuple[str | int, ...] = ()
) -> list[RefinementIssue]:
    """RF-37 for a generated D-15 carrier (DC-43), under ``prefix``."""
    origin = model.origin
    return _prefixed(
        refinements.check_origin(
            origin=origin if _present(origin) else None,
            has_assumptions_version=_present(model.assumptions_version),
            created_by=model.created_by if with_created_by else None,
        ),
        prefix,
    )


def _zone_set_manifest_issues(
    manifest: Any, prefix: tuple[str | int, ...] = ()
) -> list[RefinementIssue]:
    """RF-18, RF-28 and RF-37 for a generated zone set manifest, under ``prefix``."""
    return [
        *_prefixed(
            refinements.check_zone_set_manifest(
                zone_count=manifest.zone_count,
                artifact_roles=[a.role for a in manifest.artifacts],
                s3_keys=[a.s3_key for a in manifest.artifacts],
            ),
            prefix,
        ),
        *_origin_issues(manifest, with_created_by=True, prefix=prefix),
    ]


class ZoneSetManifest(_gen.ZoneSetManifest):
    """``ZoneSetManifest`` with RF-18 (one artifact per role, ``zoneCount`` floor), RF-28 and
    RF-37 (``origin``, ``assumptionsVersion`` and the system ``createdBy``, D-15)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _zone_set_manifest_issues(self))
        return self


class ZoneSetPointer(_gen.ZoneSetPointer):
    """``ZoneSetPointer`` with RF-37 (``origin``, ``assumptionsVersion`` and the system
    ``createdBy``, D-15)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _origin_issues(self, with_created_by=True))
        return self


class DemandPointerView(_gen.DemandPointerView):
    """``DemandPointerView`` with RF-37 (``assumptionsVersion`` follows ``origin``, D-15)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _origin_issues(self, with_created_by=False))
        return self


# ---------------------------------------------------------------------------
# Demand inputs (Requirement 24)
# ---------------------------------------------------------------------------

# No refinements: re-exported unchanged. ``TrafficInput`` and ``OdCell`` carry
# only field-level rules (enum, bound, SUMO-ID shape); the base model covers them.
# A ``bus`` ``vehicleClass`` fails the generated ``VehicleClass`` enum and
# ``to_contract_issues`` maps it to ``OD_BUS_NOT_ALLOWED`` (24.18).
TrafficInput = _gen.TrafficInput
OdCell = _gen.OdCell


def _od_triples(cells: Sequence[object]) -> list[tuple[str, str, str]]:
    """``(originZoneId, destinationZoneId, vehicleClass)`` of each OdCell, in order."""
    return [(c.origin_zone_id, c.destination_zone_id, c.vehicle_class) for c in cells]  # type: ignore[attr-defined]


class OdMatrix(RootModel[_gen.OdMatrix]):
    """``OdMatrix`` with RF-19: the OD_Keys are pairwise distinct (24.17).

    The generated ``OdMatrix`` is a type alias for a bounded ``list[OdMatrixItem]`` (a root
    list, not an object), so the public model is a ``RootModel`` wrapping it and the cells
    are ``self.root``. As a standalone contract the refinement reports at ``/{k}`` (empty
    prefix), matching the TS ``OdMatrixSchema``. The cells are themselves object models that
    run their own well-formedness checks, so this ``RootModel`` needs no ``ContractModel``
    base.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__, refinements.check_unique_od_keys(_od_triples(self.root))
        )
        return self


class TimeProfile(_gen.TimeProfile):
    """``TimeProfile`` with RF-21: ``endSeconds`` is greater than ``startSeconds`` (24.19)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_time_profile(
                self.time_window.start_seconds, self.time_window.end_seconds
            ),
        )
        return self


def _draft_time_window(time_profile: object | None) -> tuple[int, int] | None:
    """The ``(startSeconds, endSeconds)`` of an optional nested ``timeProfile``."""
    if time_profile is None or time_profile is MISSING:
        return None
    tw = time_profile.time_window  # type: ignore[attr-defined]
    return (tw.start_seconds, tw.end_seconds)


class CreateDemandBuildRequest(_gen.CreateDemandBuildRequest):
    """``CreateDemandBuildRequest`` (the Demand_Draft) with RF-20, RF-19 (nested) and RF-21.

    Strict, so the server-set ``projectId``, ``networkRevisionId``, ``demandRevisionId``,
    ``status``, ``synthetic`` and ``vTypes`` are rejected as undeclared properties (24.20).
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_demand_draft(
                traffic_input_edge_ids=[t.edge_id for t in self.traffic_inputs],
                od_cells=_od_triples(self.od_matrix),
                time_window=_draft_time_window(self.time_profile),
            ),
        )
        return self


class DemandRequest(_gen.DemandRequest):
    """``DemandRequest`` (stored ``inputs.json``, DC-9) with RF-20, RF-19 (nested) and RF-21."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_demand_draft(
                traffic_input_edge_ids=[t.edge_id for t in self.traffic_inputs],
                od_cells=_od_triples(self.od_matrix),
                time_window=_draft_time_window(self.time_profile),
            ),
        )
        return self


class DemandOdInputs(_gen.DemandOdInputs):
    """``DemandOdInputs`` (stored ``od-inputs.json``, X-01) with RF-20, RF-19 (nested), RF-21.

    ``timeProfile`` is required here, so the draft check always receives a window.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_demand_draft(
                traffic_input_edge_ids=[t.edge_id for t in self.traffic_inputs],
                od_cells=_od_triples(self.od_matrix),
                time_window=_draft_time_window(self.time_profile),
            ),
        )
        return self


class DemandSwitch(_gen.DemandSwitch):
    """``DemandSwitch`` with RF-23: the from and to demand revisions differ (24.30)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_demand_switch(
                self.from_demand_revision_id, self.to_demand_revision_id
            ),
        )
        return self


# No refinements: re-exported unchanged. Holds exactly ``expectedHeadVersionId`` and
# ``demandRevisionId`` and rejects any other property (24.31).
DemandSwitchRequest = _gen.DemandSwitchRequest


# ---------------------------------------------------------------------------
# Demand builds and manifest (Requirement 24)
# ---------------------------------------------------------------------------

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


class DemandBuild(_gen.DemandBuild):
    """``DemandBuild`` with RF-22 (status couplings) and RF-15 (failure.retryable).

    ``synthetic`` and ``dataLabel`` are fixed literals by the generated model (24.25), so a
    wrong label fails the base model before this runs. An absent ``demandRevisionId`` or
    ``failure`` is the ``MISSING`` sentinel.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        failure = self.failure
        has_failure = failure is not MISSING and failure is not None
        raise_refinement_issues(
            type(self).__name__,
            [
                *refinements.check_demand_build(
                    status=self.status,
                    has_demand_revision_id=self.demand_revision_id is not MISSING
                    and self.demand_revision_id is not None,
                    failure_code=failure.code if has_failure else None,
                    failure_retryable=failure.retryable if has_failure else None,
                ),
                *_origin_issues(self, with_created_by=True),
            ],
        )
        return self


# No refinements: a strict object with exactly one non-negative count per ``VehicleClass``
# and no ``bus`` key (24.34); the shape behind ``DemandBuild.failure.details.byVehicleClass``
# and ``DemandRevisionManifest.assumptions.odTotalsByVehicleClass`` (X-01).
PerClassCounts = _gen.PerClassCounts


def _present(value: object) -> bool:
    """Whether an optional generated field is set (absent fields are the ``MISSING`` sentinel)."""
    return value is not MISSING and value is not None


class DemandPointer(_gen.DemandPointer):
    """``DemandPointer`` (X-01) with the READY/FAILED couplings of its manifest and failure.

    ``synthetic`` and ``dataLabel`` are fixed literals by the generated model, so a wrong
    label fails the base model before this runs.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            [
                *refinements.check_demand_pointer(
                    status=self.status,
                    has_manifest_s3_key=_present(self.manifest_s3_key),
                    has_manifest_checksum=_present(self.manifest_checksum),
                    has_failure=_present(self.failure),
                ),
                *_origin_issues(self, with_created_by=False),
            ],
        )
        return self


class DemandRevisionManifest(_gen.DemandRevisionManifest):
    """``DemandRevisionManifest`` with RF-25 (routability balance, zoneSet, roles) and RF-28.

    ``synthetic`` is the literal ``true`` (9.6) and ``dataLabel`` the literal
    ``SYNTHETIC_DEMAND`` (24.38), enforced by the generated model. The per-class routability
    blocks are read in ``VehicleClass`` order through the snake_case attributes of the
    generated ``byVehicleClass`` model.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        r = self.routability
        by_class: list[tuple[str, tuple[int, int, int]]] = []
        for vehicle_class in _VEHICLE_CLASSES:
            counts = getattr(r.by_vehicle_class, vehicle_class)
            by_class.append(
                (
                    vehicle_class,
                    (counts.requested_trips, counts.routed_trips, counts.unroutable_trips),
                )
            )
        profile = self.assumptions.default_profile
        has_profile = _present(profile)
        issues: list[RefinementIssue] = []
        if has_profile:
            # The nested TS ``.superRefine`` of ``defaultProfile`` runs before the manifest one.
            issues.extend(
                refinements.check_default_profile(
                    passenger_share=profile.vehicle_class_split.passenger,
                    truck_share=profile.vehicle_class_split.truck,
                    used_gateway_edges=len(profile.gateway_capacities),
                    excluded_gateway_edges=profile.excluded_gateway_edges,
                    gateway_edge_count=profile.gateway_edge_count,
                    prefix=("assumptions", "defaultProfile"),
                    motorcycle_share=(
                        profile.vehicle_class_split.motorcycle
                        if _present(profile.vehicle_class_split.motorcycle)
                        else None
                    ),
                )
            )
        issues.extend(
            refinements.check_demand_revision_manifest(
                trip_count=self.trip_count,
                zone_set_revision_id=self.zone_set_revision_id,
                assumptions_zone_set_revision_id=self.assumptions.zone_set_revision_id,
                totals=(r.requested_trips, r.routed_trips, r.unroutable_trips),
                by_vehicle_class=by_class,
                artifact_roles=[a.role for a in self.artifacts],
                s3_keys=[a.s3_key for a in self.artifacts],
            )
        )
        issues.extend(_origin_issues(self, with_created_by=False))
        issues.extend(
            refinements.check_default_demand_manifest_profile(
                origin=self.origin if _present(self.origin) else None,
                has_default_profile=has_profile,
            )
        )
        if has_profile:
            issues.extend(
                refinements.check_default_profile_motorcycle_version(
                    assumptions_version=(
                        self.assumptions_version if _present(self.assumptions_version) else None
                    ),
                    has_motorcycle_share=_present(profile.vehicle_class_split.motorcycle),
                    has_motorcycle_rate=_present(profile.motorcycle_vehicles_per_hour),
                )
            )
        raise_refinement_issues(type(self).__name__, issues)
        return self


# ---------------------------------------------------------------------------
# Scenario operations and patch set (Requirements 4, 7, 8, 25)
# ---------------------------------------------------------------------------


def _operation_to_mapping(op: object) -> dict[str, object]:
    """A wire-name mapping of one parsed operation model, for ``operation_target_key``.

    Only the discriminator and the target fields are needed by RF-01/RF-02; absent target
    fields are omitted so ``operation_target_key`` reads exactly what its ``type`` branch
    needs. The generated operation classes expose snake_case attributes.
    """
    mapping: dict[str, object] = {"type": op.type, "opId": op.op_id}  # type: ignore[attr-defined]
    for wire, attr in (
        ("edgeId", "edge_id"),
        ("junctionId", "junction_id"),
        ("phaseId", "phase_id"),
        ("routeId", "route_id"),
    ):
        value = getattr(op, attr, None)
        if value is not None:
            mapping[wire] = value
    return mapping


class PatchSet(_gen.PatchSet):
    """``PatchSet`` with RF-01 (unique ``opId``) and RF-02 (no shared Operation_Target_Key).

    The per-operation shapes, including RF-03 (unique ``stopIds`` on an
    ``UPSERT_TRANSIT_ROUTE``), are enforced by the generated discriminated-union members
    before this validator runs. RF-02 calls ``operation_target_key`` through
    ``check_patch_set``, so the conflict rule and the merge rule share one definition. A
    conflict carries the top code ``CONFLICTING_OPERATIONS`` (4.8, 25.2).
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues: list[RefinementIssue] = []
        # RF-03 per UPSERT_TRANSIT_ROUTE operation: the generated union member is a plain
        # structural class with no validator, so the patch set runs the per-operation
        # stopIds uniqueness check, prefixing /operations/{j}, as Zod runs it on the union
        # element during the array parse.
        for index, op in enumerate(self.operations):
            if op.type == "UPSERT_TRANSIT_ROUTE":  # type: ignore[attr-defined]
                issues.extend(
                    refinements.check_unique_stop_ids(
                        op.stop_ids,  # type: ignore[attr-defined]
                        prefix=("operations", index),
                    )
                )
        operations = [_operation_to_mapping(op) for op in self.operations]
        issues.extend(refinements.check_patch_set(operations))
        raise_refinement_issues(type(self).__name__, issues)
        return self


# No refinements: re-exported unchanged. ``Scenario`` carries only field-level rules
# (ID shapes, name bound, head VersionId); the base model covers them.
Scenario = _gen.Scenario


class ScenarioVersion(_gen.ScenarioVersion):
    """``ScenarioVersion`` with RF-04 (parent coupling) and RF-24 (demand switch target).

    ``status`` is the literal ``READY`` (DC-6) and ``createdBy`` a discriminated union on
    ``kind`` (4.3), both enforced by the generated model, so a wrong status or an unknown
    ``createdBy`` kind fails the base model before this runs. An absent ``parentVersionId``
    is ``None`` (nullable, not optional); an absent ``demandSwitch`` is the ``MISSING``
    sentinel.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        switch = self.demand_switch
        has_switch = switch is not MISSING and switch is not None
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_scenario_version(
                version_id=self.version_id,
                parent_version_id=self.parent_version_id,
                demand_revision_id=self.demand_revision_id,
                demand_switch_to=switch.to_demand_revision_id if has_switch else None,
            ),
        )
        return self


# No refinements: re-exported unchanged. Strict, so the server-set ``createdBy``, ``role``
# and ``status`` are rejected as undeclared properties (1.8); it holds only
# ``parentVersionId``, ``expectedHeadVersionId``, ``demandRevisionId`` and ``patchSet``.
CreateScenarioVersionRequest = _gen.CreateScenarioVersionRequest


# ---------------------------------------------------------------------------
# Run, results, events, trajectories (Requirements 10, 11, 12)
# ---------------------------------------------------------------------------

# No refinements: re-exported unchanged. ``CreateRunRequest`` is strict, so the
# server-set fields are rejected as undeclared properties (1.8). ``RunMetrics``
# carries only field-level bounds. The generated ``ArtifactChecksum`` inlined
# object is re-exported under its own name.
CreateRunRequest = _gen.CreateRunRequest
RunMetrics = _gen.RunMetrics
ArtifactChecksum = _gen.ArtifactChecksum


class Run(_gen.Run):
    """``Run`` with RF-07 (10.3, 10.4): SUCCEEDED couples the manifest key and
    fingerprint; ``failure`` is present exactly when FAILED. ``status`` is the
    generated enum, so an unknown status fails the base model first."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_run(
                status=self.status,
                has_result_manifest_s3_key=self.result_manifest_s3_key is not MISSING,
                has_run_fingerprint=self.run_fingerprint is not MISSING,
                has_failure=self.failure is not MISSING,
            ),
        )
        return self


def _routability_args(
    routability: Any,
) -> tuple[tuple[int, int, int], list[tuple[str, tuple[int, int, int]]]]:
    """Reads a generated ``routability`` model as the tuples ``check_run_routability`` takes."""
    by_class: list[tuple[str, tuple[int, int, int]]] = []
    for vehicle_class in _VEHICLE_CLASSES:
        counts = getattr(routability.by_vehicle_class, vehicle_class)
        by_class.append(
            (vehicle_class, (counts.requested_trips, counts.routed_trips, counts.unroutable_trips))
        )
    totals = (routability.requested_trips, routability.routed_trips, routability.unroutable_trips)
    return totals, by_class


def _manifest_issues(manifest: Any, prefix: tuple[str | int, ...] = ()) -> list[RefinementIssue]:
    """RF-08 and the run routability balance for a generated manifest, under ``prefix``."""
    totals, by_class = _routability_args(manifest.routability)
    issues = refinements.check_run_routability(totals, by_class, (*prefix, "routability"))
    issues.extend(
        _prefixed(
            refinements.check_result_manifest(
                status=manifest.status,
                labels=manifest.labels,
                trajectory_keys=manifest.trajectory_keys,
                metrics_key=None if manifest.metrics_key is MISSING else manifest.metrics_key,
                checksummed_keys=[a.s3_key for a in manifest.artifact_checksums],
                edge_metrics_key=(
                    None if manifest.edge_metrics_key is MISSING else manifest.edge_metrics_key
                ),
                signal_state_keys=(
                    None if manifest.signal_state_keys is MISSING else manifest.signal_state_keys
                ),
            ),
            prefix,
        )
    )
    signal_chunks = (
        None if manifest.signal_state_chunks is MISSING else manifest.signal_state_chunks
    )
    issues.extend(
        _prefixed(
            refinements.check_signal_state_keys(
                None if manifest.signal_state_keys is MISSING else manifest.signal_state_keys,
                None
                if signal_chunks is None
                else [(c.chunk_index, c.start_seconds, c.end_seconds) for c in signal_chunks],
                manifest.duration_seconds,
            ),
            prefix,
        )
    )
    chunks = None if manifest.trajectory_chunks is MISSING else manifest.trajectory_chunks
    issues.extend(
        _prefixed(
            refinements.check_trajectory_chunks(
                None
                if chunks is None
                else [
                    (c.chunk_index, c.start_sim_time_seconds, c.end_sim_time_seconds)
                    for c in chunks
                ],
                len(manifest.trajectory_keys),
                manifest.duration_seconds,
            ),
            prefix,
        )
    )
    return issues


def _prefixed(
    issues: Sequence[RefinementIssue], prefix: tuple[str | int, ...]
) -> list[RefinementIssue]:
    return [
        RefinementIssue(path=(*prefix, *i.path), field_code=i.field_code, top_code=i.top_code)
        for i in issues
    ]


def _target_issues(targets: Sequence[Any], prefix: tuple[str | int, ...]) -> list[RefinementIssue]:
    """Cross streets only on a road segment, for each ``RecommendationTarget`` under ``prefix``."""
    issues: list[RefinementIssue] = []
    for i, target in enumerate(targets):
        issues.extend(
            _prefixed(
                refinements.check_recommendation_target(
                    target.kind, _present(target.cross_streets)
                ),
                (*prefix, i),
            )
        )
    return issues


def _recommendation_item_issues(
    items: Sequence[Any], prefix: tuple[str | int, ...]
) -> list[RefinementIssue]:
    """The target rules of each ``RecommendationItem`` of a list at ``prefix``."""
    issues: list[RefinementIssue] = []
    for i, item in enumerate(items):
        if _present(item.targets):
            issues.extend(_target_issues(item.targets, (*prefix, i, "targets")))
    return issues


class ResultManifest(_gen.ResultManifest):
    """``ResultManifest`` with RF-08 (10.8, 10.10): the data labels, trajectory-key
    uniqueness and the SUCCEEDED metrics/trajectory/checksum coupling, and the RF-25
    balance of ``routability`` (A-13)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _manifest_issues(self))
        return self


# Run documents of the simulation workflow (gaps X-01, A-03, A-13; DC-30). No refinements:
# re-exported unchanged.
CandidateIdMap = _gen.CandidateIdMap
UnroutableTrips = _gen.UnroutableTrips
RunnerFailureReport = _gen.RunnerFailureReport


class RunInputManifest(_gen.RunInputManifest):
    """``RunInputManifest`` with RF-28: each artifact role exactly once, ``s3Key`` unique."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_run_input_manifest(
                [a.role for a in self.artifacts], [a.s3_key for a in self.artifacts]
            ),
        )
        return self


class RunResultsView(_gen.RunResultsView):
    """``RunResultsView``: the nested ``run`` and ``manifest`` keep their own refinements
    (RF-07, RF-08, RF-25), reported under ``/run`` and ``/manifest`` as in TypeScript."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        run = self.run
        issues = _prefixed(
            refinements.check_run(
                status=run.status,
                has_result_manifest_s3_key=run.result_manifest_s3_key is not MISSING,
                has_run_fingerprint=run.run_fingerprint is not MISSING,
                has_failure=run.failure is not MISSING,
            ),
            ("run",),
        )
        issues.extend(_manifest_issues(self.manifest, ("manifest",)))
        raise_refinement_issues(type(self).__name__, issues)
        return self


# RunEvent members. The run.progress, run.warning and run.telemetry members have
# no refinement and are re-used as generated. The run.stage and run.completed
# members carry RF-09 (11.4, 11.6), so each is subclassed with a validator and
# the public ``RunEvent`` union is built from the refined members.
RunProgressEvent = _gen.RunEvent1
RunWarningEvent = _gen.RunEvent3


class TelemetrySample(_gen.TelemetrySample):
    """``TelemetrySample`` with RF-41 (11.7, DC-45): ``part`` does not exceed ``partCount``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_telemetry_sample(self.part, self.part_count),
        )
        return self


class RunTelemetryEvent(_gen.RunEvent5):
    """``run.telemetry`` with RF-41 on the nested sample, reported at ``/sample/part``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues = refinements.check_telemetry_sample(self.sample.part, self.sample.part_count)
        raise_refinement_issues(
            type(self).__name__,
            [
                RefinementIssue(path=("sample", *issue.path), field_code=issue.field_code)
                for issue in issues
            ],
        )
        return self


class RunStageEvent(_gen.RunEvent2):
    """``run.stage`` with RF-09: the ``(fromStatus, toStatus)`` pair is an allowed transition."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_run_stage_event(self.from_status, self.to_status),
        )
        return self


class RunCompletedEvent(_gen.RunEvent4):
    """``run.completed`` with RF-09: manifest key iff SUCCEEDED, failure category iff FAILED."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_run_completed_event(
                status=self.status,
                has_result_manifest_s3_key=self.result_manifest_s3_key is not MISSING,
                has_failure_category=self.failure_category is not MISSING,
            ),
        )
        return self


# The public ``RunEvent`` discriminated union over the five members, with the two
# refined members substituted. Wrapped in a ``RootModel`` so ``CONTRACT_MODELS``
# can map the Contract name to a model class, as ``OdMatrix`` does.
_RunEventUnion = Annotated[
    RunProgressEvent | RunStageEvent | RunWarningEvent | RunCompletedEvent | RunTelemetryEvent,
    Field(discriminator="type"),
]


class RunEvent(RootModel[_RunEventUnion]):
    """``RunEvent`` (11.1): the discriminated union of the five members. The refined
    ``run.stage`` and ``run.completed`` members carry RF-09; the other three run no
    extra validation. A ``RootModel`` so the registry maps the name to a class."""


class TrajectoryChunk(_gen.TrajectoryChunk):
    """``TrajectoryChunk`` with RF-10 (12.3, 12.4, 12.5): window order, per-vehicle
    frame-time range and monotonicity, total frame count and unique ``vehicleId``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        vehicles = [(v.vehicle_id, [frame[0] for frame in v.frames]) for v in self.vehicles]
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_trajectory_chunk(
                start_sim_time_seconds=self.start_sim_time_seconds,
                end_sim_time_seconds=self.end_sim_time_seconds,
                vehicles=vehicles,
                max_frames=_MAX_FRAMES_PER_TRAJECTORY_CHUNK,
            ),
        )
        return self


# ---------------------------------------------------------------------------
# Comparison (Requirements 5, 13)
# ---------------------------------------------------------------------------

# No refinements of their own: re-exported unchanged. As standalone embedded
# contracts a `DeltaEntry`, a `ComparisonDisclosure`, a `ComparisonLimitation`, a
# `ComparisonProvenanceEntry` and a `DemandTotalsEntry` carry only field-level
# shape rules (enums, bounds, ID and checksum patterns); RF-05, RF-06, RF-29 to
# RF-32 run on the enclosing `ComparisonResult`, where the cross-field relations
# live. The generated discriminated-union alias and the limitation / provenance /
# demand-totals classes are re-exported under their Contract names.
DeltaEntry = _gen.DeltaEntry
ComparisonLimitation = _gen.ComparisonLimitation
ComparisonProvenanceEntry = _gen.ComparisonProvenanceEntry
DemandTotalsEntry = _gen.DemandTotalsEntry


class ComparisonDisclosure(RootModel[_gen.ComparisonDisclosure]):
    """``ComparisonDisclosure`` (5.9): the discriminated union of the two members.

    The generated ``ComparisonDisclosure`` is a ``type`` alias for an annotated union,
    so the public model is a ``RootModel`` wrapping it, as ``RunEvent`` and ``OdMatrix``
    do, giving the registry a model class to map. The members carry only field-level
    shape rules."""


class ComparisonResult(_gen.ComparisonResult):
    """``ComparisonResult`` with RF-05, RF-06, RF-29, RF-30, RF-31 and RF-32.

    The cross-field comparison rules run here: `comparable` couples
    `deltas`/`mismatches`, the baseline is not a candidate, run IDs are unique and
    referenced consistently, every delta's arithmetic and labels match, provenance
    holds the baseline and every candidate, and `demandTotals` is present exactly
    for a DEMAND comparison. An absent `demandTotals` is the ``MISSING`` sentinel.
    The base model enforces every shape and bound first (R-01).
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        demand_totals = self.demand_totals
        has_demand_totals = demand_totals is not MISSING and demand_totals is not None
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_comparison_result(
                comparable=self.comparable,
                comparison_kind=self.comparison_kind,
                baseline_run_id=self.baseline_run_id,
                comparison_run_ids=list(self.comparison_run_ids),
                mismatch_run_ids=[m.run_id for m in self.mismatches],
                deltas=[
                    (
                        d.candidate_run_id,
                        d.metric,
                        d.unit,
                        d.baseline,
                        d.candidate,
                        d.delta,
                        d.delta_percent,
                        d.better_direction,
                        d.outcome,
                        None if d.delta_percent_reason is MISSING else d.delta_percent_reason,
                    )
                    for d in self.deltas
                ],
                disclosure_run_ids=[d.run_id for d in self.disclosures],
                provenance=[(p.run_id, p.role) for p in self.provenance],
                demand_total_run_ids=(
                    [t.run_id for t in demand_totals] if has_demand_totals else None
                ),
            ),
        )
        return self


# ---------------------------------------------------------------------------
# Comparison requests and list views (scenario-comparison CR-03, CR-06; DC-31)
# ---------------------------------------------------------------------------
# No refinements: the strict base models carry every rule (shapes, the 1..MAX_COMPARISON_RUNS
# bound, the MAX_COMPARISON_LIST_PAGE bound and the nullable token).
CreateComparisonRequest = _gen.CreateComparisonRequest
ComparisonSummary = _gen.ComparisonSummary
ComparisonListResponse = _gen.ComparisonListResponse
# ---------------------------------------------------------------------------
# Edge metrics (3d-playback A-01, X-02; DC-31)
# ---------------------------------------------------------------------------
EdgeMetricItem = _gen.EdgeMetricItem


class EdgeMetrics(_gen.EdgeMetrics):
    """``EdgeMetrics`` with unique ``items[].edgeId`` (``DUPLICATE`` at the second occurrence)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_edge_metrics([item.edge_id for item in self.items]),
        )
        return self


# ---------------------------------------------------------------------------
# Signal state chunk (3d-sumo-scene Requirement 5, DC-44)
# ---------------------------------------------------------------------------
class SignalStateChunk(_gen.SignalStateChunk):
    """``SignalStateChunk`` with Requirements 5.2 and 5.3: window order, unique ``tlsId``, state
    lengths equal to ``linkCount``, no repeated state and strictly increasing change times
    inside ``(startSeconds, endSeconds]``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_signal_state_chunk(
                start_seconds=self.start_seconds,
                end_seconds=self.end_seconds,
                signals=[
                    (
                        signal.tls_id,
                        signal.link_count,
                        signal.initial,
                        [(change.t, change.state) for change in signal.changes],
                    )
                    for signal in self.signals
                ],
            ),
        )
        return self


# ---------------------------------------------------------------------------
# Network geometry (contracts-network-geometry, DC-41)
# ---------------------------------------------------------------------------
class NetworkGeometry(_gen.NetworkGeometry):
    """``NetworkGeometry`` with unique ids, the TLS coupling and the junction polygon rings."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues = refinements.check_network_geometry(
            [lane.lane_id for lane in self.lanes],
            [(c.id, c.tls_id, c.tls_link_index) for c in self.connections],
            [(j.junction_id, j.signalized, j.tls_id) for j in self.junctions],
        )
        for index, junction in enumerate(self.junctions):
            if junction.shape is not None:
                issues.extend(
                    refinements.check_polygon(
                        junction.shape.coordinates, ("junctions", index, "shape")
                    )
                )
        raise_refinement_issues(type(self).__name__, issues)
        return self


# ---------------------------------------------------------------------------
# Sidewalks (sidewalk-geometry proposal C-1, DC-46)
# ---------------------------------------------------------------------------


class SidewalksFeatureCollection(_gen.SidewalksFeatureCollection):
    """``SidewalksFeatureCollection`` with the per-feature source rules (DC-46).

    Kind, geometry type, ID prefix and properties must agree with ``source``.
    ``visualOnly`` and ``dataLabel`` are generated ``Literal`` fields.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues: list[RefinementIssue] = []
        for index, feature in enumerate(self.features):
            p = feature.properties
            issues.extend(
                refinements.check_sidewalks_feature(
                    feature_id=feature.id,
                    geometry_type=feature.geometry.type,
                    kind=p.kind,
                    source=p.source,
                    present={
                        "side": _present(p.side),
                        "hostEdgeId": _present(p.host_edge_id),
                        "osmWayIds": _present(p.osm_way_ids),
                        "offsetMeters": _present(p.offset_meters),
                        "highwayClass": _present(p.highway_class),
                        "osmNodeId": _present(p.osm_node_id),
                        "crossing": _present(p.crossing),
                    },
                    osm_way_ids_length=len(p.osm_way_ids) if _present(p.osm_way_ids) else 0,
                    prefix=("features", index),
                )
            )
        raise_refinement_issues(type(self).__name__, issues)
        return self


# ---------------------------------------------------------------------------
# Planning (Requirement 14)
# ---------------------------------------------------------------------------


# No refinements of its own: re-exported unchanged. As a standalone embedded
# contract a ``PlanningCandidate`` carries only field-level shape rules (the
# candidate ID shape, the operation union, the rationale and assumption bounds,
# the ``validated`` flag); RF-14 runs on the enclosing ``PlanningProposal``,
# where the cross-operation and cross-candidate relations live. The generated
# class for the standalone embedded contract keeps the Contract name
# ``PlanningCandidate``; the structurally identical class the proposal embeds its
# candidates with is generated separately.
class PlanningCandidate(_gen.PlanningCandidate):
    """``PlanningCandidate``: the places in ``targets`` follow the target rules
    (spin-agent-delegation), reported at ``/targets/{i}``. The operation rules run on the
    enclosing ``PlanningProposal``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues = _target_issues(self.targets, ("targets",)) if _present(self.targets) else []
        raise_refinement_issues(type(self).__name__, issues)
        return self


def _proposal_issues(proposal: Any, prefix: tuple[str | int, ...] = ()) -> list[RefinementIssue]:
    """RF-14, RF-01, RF-02 and RF-03 for a generated proposal, under ``prefix``.

    Works on the proposal class and on the structurally identical class a planning request
    view embeds.
    """
    issues: list[RefinementIssue] = []
    # RF-03 per UPSERT_TRANSIT_ROUTE operation in each candidate: the generated union
    # member is a plain structural class with no validator, so the proposal runs the
    # per-operation stopIds uniqueness check, prefixing /candidates/{c}/operations/{j}.
    for c, candidate in enumerate(proposal.candidates):
        for j, op in enumerate(candidate.operations):
            if op.type == "UPSERT_TRANSIT_ROUTE":
                issues.extend(
                    refinements.check_unique_stop_ids(
                        op.stop_ids, prefix=("candidates", c, "operations", j)
                    )
                )
    # spin-agent-delegation: the target rules of each candidate's places.
    for c, candidate in enumerate(proposal.candidates):
        if _present(candidate.targets):
            issues.extend(_target_issues(candidate.targets, ("candidates", c, "targets")))
    issues.extend(
        refinements.check_planning_proposal(
            candidate_ids=[candidate.candidate_id for candidate in proposal.candidates],
            candidate_operations=[
                [_operation_to_mapping(op) for op in candidate.operations]
                for candidate in proposal.candidates
            ],
            origin=proposal.origin if _present(proposal.origin) else None,
            has_goal=_present(proposal.goal),
            candidate_validated=[candidate.validated for candidate in proposal.candidates],
        )
    )
    return _prefixed(issues, prefix)


class PlanningProposal(_gen.PlanningProposal):
    """``PlanningProposal`` with RF-14 (14.5, 14.6).

    ``requiresUserApproval`` is the literal ``true`` (14.3), enforced by the generated
    model, so a proposal that tries to skip approval fails the base model before this
    runs. RF-14 makes ``candidateId`` unique across the proposal and, inside each
    candidate, applies RF-01 (unique ``opId``) and RF-02 (no shared Operation_Target_Key),
    reusing ``operation_target_key`` through ``check_planning_proposal``. The per-operation
    shapes, including RF-03 (unique ``stopIds`` on an ``UPSERT_TRANSIT_ROUTE``), are
    enforced by the generated discriminated-union members before this validator runs, as
    in ``PatchSet``.
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _proposal_issues(self))
        return self


# No refinements: re-exported unchanged. Strict, so the path-supplied ``projectId`` and the
# server-set ``createdBy``, ``role``, ``status`` and ``requestId`` are rejected as
# undeclared properties (14.9); it holds only ``scenarioId``, ``areaId``,
# ``sourceScenarioVersionId``, ``goal``, ``locale`` and an optional ``note``.
CreatePlanningRequest = _gen.CreatePlanningRequest


# ---------------------------------------------------------------------------
# AI evaluation report (Requirement 15)
# ---------------------------------------------------------------------------

# No refinements of its own: re-exported unchanged. As a standalone embedded
# contract an ``EvaluationFinding`` carries only field-level shape rules (the
# metric and unit enums, the run-ID shapes, the unique ``evidenceRunIds`` list);
# RF-06 and RF-13 run on the enclosing ``EvaluationReport``, where the cross-field
# relations live.
EvaluationFinding = _gen.EvaluationFinding


def _report_issues(report: Any, prefix: tuple[str | int, ...] = ()) -> list[RefinementIssue]:
    """RF-06, RF-13 and the DC-33 couplings of a generated report, under ``prefix``.

    Works on the report class and on the structurally identical class a request view embeds.
    """
    findings = report.findings
    issues = refinements.check_evaluation_report(
        comparable=report.comparable,
        baseline_run_id=report.baseline_run_id,
        comparison_run_ids=list(report.comparison_run_ids),
        findings=[
            (
                f.metric,
                f.candidate_run_id,
                f.baseline,
                f.candidate,
                f.delta,
                f.unit,
                list(f.evidence_run_ids),
            )
            for f in findings
        ],
        limitations=list(report.limitations),
        finding_outcomes=[None if f.outcome is MISSING else f.outcome for f in findings],
        comparison_id=report.comparison_id,
        numeric_deltas_ref=(
            None if report.numeric_deltas_ref is MISSING else report.numeric_deltas_ref
        ),
        scenario_version_run_ids=(
            None
            if report.scenario_version_ids is MISSING
            else [entry.run_id for entry in report.scenario_version_ids]
        ),
    )
    # spin-agent-delegation: the target rules of the places the recommendation names.
    if _present(report.recommendation_targets):
        issues = [
            *issues,
            *_target_issues(report.recommendation_targets, ("recommendationTargets",)),
        ]
    return _prefixed(issues, prefix)


class EvaluationReport(_gen.EvaluationReport):
    """``EvaluationReport`` with RF-06 on findings and RF-13 (15.1-15.4).

    ``numericDeltasSource`` is the literal ``computed-tool`` (15.7), enforced by the
    generated model, so a report that names another source fails the base model
    before this runs. RF-06 ties each finding's ``delta`` to ``candidate - baseline``
    and its ``unit`` to the metric; RF-13 couples ``comparable`` to ``findings``,
    keeps each finding's ``candidateRunId`` a candidate with its baseline and
    candidate in ``evidenceRunIds``, and requires one ``limitations`` entry to start
    with ``SYNTHETIC_DEMAND_LIMITATION``. The base model enforces every shape and
    bound first (R-01).
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _report_issues(self))
        return self


@dataclass(frozen=True, slots=True)
class ReportMismatch:
    """Why a report does not match its ``ComparisonResult``: the JSON Pointer of the
    first differing field and the reason (15.5, 15.8, DC-14)."""

    path: str
    # COMPARISON_ID | COMPARISON_KIND | COMPARABLE | FINDING_NOT_IN_COMPARISON | VALUE_MISMATCH
    reason: str


def check_report_against_comparison(
    report: EvaluationReport, comparison: ComparisonResult
) -> ReportMismatch | None:
    """Checks an ``EvaluationReport`` against the ``ComparisonResult`` it cites.

    The Python twin of TS ``checkReportAgainstComparison`` (15.5, 15.8). The checks
    run in the DC-14 order — ``/comparisonId``, then ``/comparisonKind``, then
    ``/comparable``, then the findings in report order — and the first failing check
    is returned, so a report written for a different comparison is reported as a
    wrong ID, not as a list of mismatched numbers. Findings are matched to deltas by
    ``(candidateRunId, metric)``; a matched finding's ``baseline``, ``candidate``,
    ``delta`` and ``unit`` must be exactly equal, because the report copies the
    numbers rather than recomputing them. Returns ``None`` when the report matches.
    """
    if report.comparison_id != comparison.comparison_id:
        return ReportMismatch(path="/comparisonId", reason="COMPARISON_ID")
    if report.comparison_kind != comparison.comparison_kind:
        return ReportMismatch(path="/comparisonKind", reason="COMPARISON_KIND")
    if report.comparable != comparison.comparable:
        return ReportMismatch(path="/comparable", reason="COMPARABLE")

    deltas_by_key: dict[tuple[str, str], object] = {}
    for delta in comparison.deltas:
        deltas_by_key[(delta.candidate_run_id, delta.metric)] = delta

    for index, finding in enumerate(report.findings):
        base = f"/findings/{index}"
        delta = deltas_by_key.get((finding.candidate_run_id, finding.metric))
        if delta is None:
            return ReportMismatch(path=base, reason="FINDING_NOT_IN_COMPARISON")
        if finding.baseline != delta.baseline:  # type: ignore[attr-defined]
            return ReportMismatch(path=f"{base}/baseline", reason="VALUE_MISMATCH")
        if finding.candidate != delta.candidate:  # type: ignore[attr-defined]
            return ReportMismatch(path=f"{base}/candidate", reason="VALUE_MISMATCH")
        if finding.delta != delta.delta:  # type: ignore[attr-defined]
            return ReportMismatch(path=f"{base}/delta", reason="VALUE_MISMATCH")
        if finding.unit != delta.unit:  # type: ignore[attr-defined]
            return ReportMismatch(path=f"{base}/unit", reason="VALUE_MISMATCH")
        if finding.outcome is not MISSING and finding.outcome != delta.outcome:  # type: ignore[attr-defined]
            return ReportMismatch(path=f"{base}/outcome", reason="VALUE_MISMATCH")

    return None


# ---------------------------------------------------------------------------
# AI evaluation report list (Requirement 27)
# ---------------------------------------------------------------------------

# No refinements: re-exported unchanged. An ``EvaluationReportSummary`` carries only
# field-level shape rules (the ``req-`` and ``rep-`` ID shapes, the nullable
# Planning_Goal, the locale enum, the timestamp) and rejects any undeclared property
# of the full report (27.3); the base model covers them. ``goal`` is a required
# nullable field, so an absent key fails the base model.
EvaluationReportSummary = _gen.EvaluationReportSummary


class EvaluationReportList(_gen.EvaluationReportList):
    """``EvaluationReportList`` with RF-35 (27.6): ``items[].requestId`` is unique.

    The ``MAX_EVALUATION_REPORTS_PAGE`` cap on ``items`` is the base ``items`` bound. RF-35
    reports a ``DUPLICATE`` at ``/items/{k}/requestId`` of the second occurrence. The
    per-item shapes are enforced by the generated model before this runs (R-01).
    """

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_evaluation_report_list([item.request_id for item in self.items]),
        )
        return self


# ---------------------------------------------------------------------------
# AI request contracts and the G-08 page contracts (DC-33)
# ---------------------------------------------------------------------------


class CreateEvaluationRequest(_gen.CreateEvaluationRequest):
    """``CreateEvaluationRequest``: exactly one of ``comparisonId`` or the complete pair
    (``baselineRunId`` with ``comparisonRunIds``), reported at ``/comparisonId``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_create_evaluation_request(
                has_comparison_id=_present(self.comparison_id),
                has_baseline_run_id=_present(self.baseline_run_id),
                has_comparison_run_ids=_present(self.comparison_run_ids),
            ),
        )
        return self


# No refinements: re-exported unchanged.
EvaluationRequestAccepted = _gen.EvaluationRequestAccepted
PlanningRequestAccepted = _gen.PlanningRequestAccepted
ScenarioPage = _gen.ScenarioPage


# ---------------------------------------------------------------------------
# AI Helper chat and memory (DC-49)
# ---------------------------------------------------------------------------
def _helper_focus_issues(context: Any, prefix: tuple[str | int, ...]) -> list[RefinementIssue]:
    """The ``focus.bounds`` ordering and span rule of a generated Helper context (DC-53)."""
    focus = context.focus
    if not _present(focus) or not _present(focus.bounds):
        return []
    return _prefixed(
        refinements.check_helper_focus_bounds(
            tuple(focus.bounds),  # type: ignore[arg-type]
            _MAX_HELPER_FOCUS_SPAN_DEGREES,
        ),
        (*prefix, "focus", "bounds"),
    )


def _helper_desire_line_issues(
    context: Any, prefix: tuple[str | int, ...]
) -> list[RefinementIssue]:
    """The two-different-zones rule of each selected Desire_Line of a generated Helper
    context (DC-58), at ``…/selectedDesireLines/{i}``."""
    lines = context.selected_desire_lines
    if not _present(lines):
        return []
    return _prefixed(
        refinements.check_helper_desire_lines(
            [(line.origin_zone_id, line.destination_zone_id) for line in lines]
        ),
        (*prefix, "selectedDesireLines"),
    )


def _has_selected_zone_feature(context: Any) -> bool:
    """Whether a generated Helper context selects a zone or a Desire_Line (DC-58)."""
    return any(
        _present(value) and bool(value)
        for value in (context.selected_zone_ids, context.selected_desire_lines)
    )


class HelperChatContext(_gen.HelperChatContext):
    """``HelperChatContext``: ``focus.bounds`` is ordered and within the maximum span
    (DC-53), reported at ``/focus/bounds``; each selected Desire_Line joins two different
    zones (DC-58), reported at ``/selectedDesireLines/{i}``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            [*_helper_focus_issues(self, ()), *_helper_desire_line_issues(self, ())],
        )
        return self


class HelperChatRequest(_gen.HelperChatRequest):
    """``HelperChatRequest``: a selected edge or junction needs a ``networkRevisionId``,
    reported at ``/networkRevisionId``; a selected zone or Desire_Line needs a
    ``zoneSetRevisionId``, reported at ``/zoneSetRevisionId`` (DC-58)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            [
                *_helper_focus_issues(self.context, ("context",)),
                *_helper_desire_line_issues(self.context, ("context",)),
                *refinements.check_helper_chat_request(
                    has_selected_network_feature=bool(
                        self.context.selected_edge_ids or self.context.selected_junction_ids
                    ),
                    has_selected_signal=_present(self.context.selected_signal_ids)
                    and bool(self.context.selected_signal_ids),
                    has_focus=_present(self.context.focus),
                    has_network_revision_id=_present(self.network_revision_id),
                    has_scenario_version_id=_present(self.scenario_version_id),
                    has_scenario_id=_present(self.scenario_id),
                    has_run_id=_present(self.run_id),
                    has_playback=_present(self.context.playback),
                    has_selected_zone_feature=_has_selected_zone_feature(self.context),
                    has_zone_set_revision_id=_present(self.zone_set_revision_id),
                ),
            ],
        )
        return self


class HelperMemoryClearRequest(_gen.HelperMemoryClearRequest):
    """``HelperMemoryClearRequest``: ``recordIds`` is present exactly when ``scope`` is
    ``SELECTED``, reported at ``/recordIds``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_helper_memory_clear_request(
                scope=self.scope, has_record_ids=_present(self.record_ids)
            ),
        )
        return self


def _delegate_to_evaluation_issues(action: Any) -> list[RefinementIssue]:
    """The one-of rule of an evaluation request's inputs, for an action or a delegation."""
    return refinements.check_create_evaluation_request(
        has_comparison_id=_present(action.comparison_id),
        has_baseline_run_id=_present(action.baseline_run_id),
        has_comparison_run_ids=_present(action.comparison_run_ids),
    )


def _delegation_issues(
    delegation: Any, prefix: tuple[str | int, ...] = ()
) -> list[RefinementIssue]:
    """The rules of a ``delegation`` object under ``prefix``: an evaluation delegation keeps the
    one-of rule of ``CreateEvaluationRequest``, and the places of its recommendations follow the
    target rules."""
    issues: list[RefinementIssue] = []
    if delegation.target == "evaluation":
        issues.extend(_delegate_to_evaluation_issues(delegation))
    if _present(delegation.recommendations):
        issues.extend(_recommendation_item_issues(delegation.recommendations, ("recommendations",)))
    return _prefixed(issues, prefix)


class HelperChatResponse(_gen.HelperChatResponse):
    """``HelperChatResponse``: at most one ``reviewScenarioProposal`` and one ``showDelegation``
    action per reply (DC-55, DC-57), each reported as ``INVARIANT_VIOLATED`` at ``/uiActions/{i}``
    of the second one, and the rules of the optional ``delegation`` object."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        types = [action.type for action in self.ui_actions]
        issues = [
            *refinements.check_at_most_one_action(types, "reviewScenarioProposal"),
            *refinements.check_at_most_one_action(types, "showDelegation"),
        ]
        if _present(self.delegation):
            issues.extend(_delegation_issues(self.delegation, ("delegation",)))
        raise_refinement_issues(type(self).__name__, issues)
        return self


class HelperAgentChatResponse(_gen.HelperAgentChatResponse):
    """``HelperAgentChatResponse``: at most one ``proposeScenarioEdit`` action (DC-55, 17.5) and
    at most one delegation request per reply (DC-57), each reported as ``INVARIANT_VIOLATED`` at
    ``/uiActions/{i}`` of the second one, and the one-of rule of each ``delegateToEvaluation``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        types = [action.type for action in self.ui_actions]
        issues = [
            *refinements.check_at_most_one_action(types, "proposeScenarioEdit"),
            *refinements.check_at_most_one_action(
                types, ("delegateToPlanning", "delegateToEvaluation")
            ),
        ]
        for i, action in enumerate(self.ui_actions):
            if action.type == "delegateToEvaluation":
                issues.extend(_prefixed(_delegate_to_evaluation_issues(action), ("uiActions", i)))
        raise_refinement_issues(type(self).__name__, issues)
        return self


class HelperDelegateToEvaluationAction(_gen.HelperDelegateToEvaluationAction):
    """``HelperDelegateToEvaluationAction``: exactly one of ``comparisonId`` or the complete
    pair (``baselineRunId`` with ``comparisonRunIds``), as in ``CreateEvaluationRequest``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _delegate_to_evaluation_issues(self))
        return self


class RecommendationTarget(_gen.RecommendationTarget):
    """``RecommendationTarget``: ``crossStreets`` applies to a ``ROAD_SEGMENT`` only, reported as
    ``INVARIANT_VIOLATED`` at ``/crossStreets``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_recommendation_target(self.kind, _present(self.cross_streets)),
        )
        return self


class RecommendationItem(_gen.RecommendationItem):
    """``RecommendationItem``: the target rules for each place in ``targets``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues = _target_issues(self.targets, ("targets",)) if _present(self.targets) else []
        raise_refinement_issues(type(self).__name__, issues)
        return self


class Recommendation(_gen.Recommendation):
    """``Recommendation``: no duplicate run IDs, no runs on a ``planning`` record and the
    target rules for the places of each item."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            [
                *refinements.check_recommendation(self.source_agent, list(self.run_ids)),
                *_recommendation_item_issues(self.recommendations, ("recommendations",)),
            ],
        )
        return self


class HelperPlanningDelegation(_gen.HelperPlanningDelegation1):
    """The ``planning`` member of ``HelperDelegation``: the target rules for its recommendations."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _delegation_issues(self))
        return self


class HelperEvaluationDelegation(_gen.HelperEvaluationDelegation1):
    """The ``evaluation`` member of ``HelperDelegation``: the one-of rule and the target rules."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _delegation_issues(self))
        return self


_HelperDelegationUnion = Annotated[
    HelperPlanningDelegation | HelperEvaluationDelegation,
    Field(discriminator="target"),
]


class HelperDelegation(RootModel[_HelperDelegationUnion]):
    """``HelperDelegation``: the Delegation card payload, discriminated on ``target``. A
    ``RootModel`` so the registry maps the name to a class, as ``RunEvent`` does."""


# No refinements: re-exported unchanged.
HelperComputedChange = _gen.HelperComputedChange
HelperReviewScenarioProposalAction = _gen.HelperReviewScenarioProposalAction
HelperProposeScenarioEditAction = _gen.HelperProposeScenarioEditAction
HelperDelegateToPlanningAction = _gen.HelperDelegateToPlanningAction
HelperShowDelegationAction = _gen.HelperShowDelegationAction
RejectCandidateRequest = _gen.RejectCandidateRequest
CandidateDecision = _gen.CandidateDecision
HelperMemoryRecord = _gen.HelperMemoryRecord
HelperMemoryListRequest = _gen.HelperMemoryListRequest
HelperMemoryListResponse = _gen.HelperMemoryListResponse
HelperMemoryClearResponse = _gen.HelperMemoryClearResponse


def _failure_issues(failure: Any, prefix: tuple[str | int, ...]) -> list[RefinementIssue]:
    """RF-15 for an embedded ``failure`` envelope: ``retryable`` follows the code table."""
    return refinements.check_retryable(failure.code, failure.retryable, (*prefix, "retryable"))


class EvaluationRequestView(_gen.EvaluationRequestView):
    """``EvaluationRequestView`` with its status couplings. The nested report and failure keep
    their own refinements (RF-06, RF-13, DC-33, RF-15), reported under ``/report`` and
    ``/failure`` as in TypeScript."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues = refinements.check_evaluation_request_view(
            status=self.status,
            has_report=_present(self.report),
            has_failure=_present(self.failure),
            has_insufficient_runs=_present(self.insufficient_runs),
            has_message=_present(self.message),
            has_suggested_action=_present(self.suggested_action),
        )
        if _present(self.report):
            issues.extend(_report_issues(self.report, ("report",)))
        if _present(self.failure):
            issues.extend(_failure_issues(self.failure, ("failure",)))
        raise_refinement_issues(type(self).__name__, issues)
        return self


class PlanningRequestView(_gen.PlanningRequestView):
    """``PlanningRequestView`` with its status couplings. The nested proposal and failure keep
    their own refinements (RF-14, RF-15), reported under ``/proposal`` and ``/failure``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues = refinements.check_planning_request_view(
            status=self.status,
            has_proposal=_present(self.proposal),
            has_failure=_present(self.failure),
        )
        if _present(self.proposal):
            issues.extend(_proposal_issues(self.proposal, ("proposal",)))
        if _present(self.failure):
            issues.extend(_failure_issues(self.failure, ("failure",)))
        raise_refinement_issues(type(self).__name__, issues)
        return self


class RunPage(_gen.RunPage):
    """``RunPage``: every item keeps ``Run`` RF-07, reported under ``/items/{k}``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues: list[RefinementIssue] = []
        for index, run in enumerate(self.items):
            issues.extend(
                _prefixed(
                    refinements.check_run(
                        status=run.status,
                        has_result_manifest_s3_key=run.result_manifest_s3_key is not MISSING,
                        has_run_fingerprint=run.run_fingerprint is not MISSING,
                        has_failure=run.failure is not MISSING,
                    ),
                    ("items", index),
                )
            )
        raise_refinement_issues(type(self).__name__, issues)
        return self


# ---------------------------------------------------------------------------
# 2d-editor list and create views (G-03, DC-36)
# ---------------------------------------------------------------------------
class ZoneSetPage(_gen.ZoneSetPage):
    """``ZoneSetPage``: every item keeps ``ZoneSetPointer`` RF-37, reported under ``/items/{k}``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues: list[RefinementIssue] = []
        for index, item in enumerate(self.items):
            issues.extend(_origin_issues(item, with_created_by=True, prefix=("items", index)))
        raise_refinement_issues(type(self).__name__, issues)
        return self


class DemandRevisionPage(_gen.DemandRevisionPage):
    """``DemandRevisionPage``: each item keeps ``DemandPointerView`` RF-37 under ``/items/{k}``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues: list[RefinementIssue] = []
        for index, item in enumerate(self.items):
            issues.extend(_origin_issues(item, with_created_by=False, prefix=("items", index)))
        raise_refinement_issues(type(self).__name__, issues)
        return self


def _default_demand_issues(
    default_demand: Any, prefix: tuple[str | int, ...]
) -> list[RefinementIssue]:
    """RF-40 for a generated ``defaultDemand`` object, under ``prefix`` (relative to the model)."""
    failure = default_demand.failure
    has_failure = _present(failure)
    return refinements.check_default_demand(
        status=default_demand.status,
        has_zone_set_revision_id=_present(default_demand.zone_set_revision_id),
        has_demand_revision_id=_present(default_demand.demand_revision_id),
        failure_code=failure.code if has_failure else None,
        failure_retryable=failure.retryable if has_failure else None,
        prefix=prefix,
    )


def _study_area_issues(area: Any, prefix: tuple[str | int, ...]) -> list[RefinementIssue]:
    """RF-12 and RF-40 for a generated study area, under ``prefix``.

    The nested ``defaultDemand`` issues come first, as the TS nested ``.superRefine`` runs
    before the study area one.
    """
    ring = [tuple(position) for position in area.boundary.coordinates[0]]
    has_default_demand = _present(area.default_demand)
    issues: list[RefinementIssue] = []
    if has_default_demand:
        issues.extend(_default_demand_issues(area.default_demand, (*prefix, "defaultDemand")))
    issues.extend(
        _prefixed(
            refinements.check_study_area(
                status=area.status,
                boundary_ring=ring,
                bbox=area.bbox_wgs84,
                has_network_revision_id=area.network_revision_id is not MISSING,
                has_failure=area.failure is not MISSING,
                has_default_demand=has_default_demand,
            ),
            prefix,
        )
    )
    return issues


class StudyAreaPage(_gen.StudyAreaPage):
    """``StudyAreaPage``: every item keeps ``StudyArea`` RF-12, reported under ``/items/{k}``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues: list[RefinementIssue] = []
        for index, area in enumerate(self.items):
            issues.extend(_study_area_issues(area, ("items", index)))
        raise_refinement_issues(type(self).__name__, issues)
        return self


class CreateScenarioResponse(_gen.CreateScenarioResponse):
    """``CreateScenarioResponse``: the new version keeps ``ScenarioVersion`` RF-04 and RF-24,
    reported under ``/version``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        switch = self.version.demand_switch
        has_switch = switch is not MISSING and switch is not None
        raise_refinement_issues(
            type(self).__name__,
            _prefixed(
                refinements.check_scenario_version(
                    version_id=self.version.version_id,
                    parent_version_id=self.version.parent_version_id,
                    demand_revision_id=self.version.demand_revision_id,
                    demand_switch_to=switch.to_demand_revision_id if has_switch else None,
                ),
                ("version",),
            ),
        )
        return self


class ZoneSetWithManifest(_gen.ZoneSetWithManifest):
    """``ZoneSetWithManifest``: the pointer keeps ``ZoneSetPointer`` RF-37 under ``/pointer`` and
    the manifest keeps ``ZoneSetManifest`` RF-18, RF-28 and RF-37 under ``/manifest``."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            [
                *_origin_issues(self.pointer, with_created_by=True, prefix=("pointer",)),
                *_zone_set_manifest_issues(self.manifest, ("manifest",)),
            ],
        )
        return self


class DefaultDemand(_gen.DefaultDemand):
    """``DefaultDemand`` (``StudyArea.defaultDemand``, D-15) with RF-40: both revision IDs when
    READY, ``failure`` exactly when FAILED, and ``failure.retryable`` from the code table."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, _default_demand_issues(self, ()))
        return self


class DefaultDemandInputs(_gen.DefaultDemandInputs):
    """``DefaultDemandInputs`` (D-15) with RF-39: unique edges, none in the internal zone."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_default_demand_inputs(
                internal_zone_id=self.internal_zone_id,
                gateways=[(g.edge_id, g.zone_id) for g in self.gateway_edges],
            ),
        )
        return self


def is_newer_event(last_sequence: int | None, event: object) -> bool:
    """Whether ``event`` is newer than the last sequence seen (11.9).

    The Python twin of TS ``isNewerEvent``. Returns ``True`` only when
    ``event.sequence`` is greater than ``last_sequence``; a ``None`` ``last_sequence``
    (no event seen yet) returns ``True``. ``event`` may be a parsed ``RunEvent`` member
    model or a mapping with a ``sequence`` key, so a reader need not parse first.
    """
    if last_sequence is None:
        return True
    sequence = event["sequence"] if isinstance(event, dict) else event.sequence  # type: ignore[union-attr]
    return sequence > last_sequence


# Registered Contract name -> public model, same names as TS ``CONTRACTS``.
# Most models subclass ``ContractModel``; ``OdMatrix`` is a ``RootModel`` over a bounded
# list, so the mapping is typed to the common ``BaseModel`` base.
CONTRACT_MODELS: Mapping[str, type[BaseModel]] = MappingProxyType(
    {
        "ErrorEnvelope": ErrorEnvelope,
        "ProjectMembership": ProjectMembership,
        "AllowlistUser": AllowlistUser,
        "CreateAllowlistUserRequest": CreateAllowlistUserRequest,
        "ChangeRoleRequest": ChangeRoleRequest,
        "ProjectMemberView": ProjectMemberView,
        "ProjectMemberListResponse": ProjectMemberListResponse,
        "Project": Project,
        "CreateProjectRequest": CreateProjectRequest,
        "StudyArea": StudyArea,
        "NetworkRevisionManifest": NetworkRevisionManifest,
        "NetworkIdIndex": NetworkIdIndex,
        "Zone": Zone,
        "ZoneInput": ZoneInput,
        "CreateZoneSetRequest": CreateZoneSetRequest,
        "ZoneSet": ZoneSet,
        "ZoneSetManifest": ZoneSetManifest,
        "TrafficInput": TrafficInput,
        "OdCell": OdCell,
        "OdMatrix": OdMatrix,
        "TimeProfile": TimeProfile,
        "CreateDemandBuildRequest": CreateDemandBuildRequest,
        "DemandRequest": DemandRequest,
        "DemandOdInputs": DemandOdInputs,
        "DemandSwitch": DemandSwitch,
        "DemandSwitchRequest": DemandSwitchRequest,
        "DemandBuild": DemandBuild,
        "PerClassCounts": PerClassCounts,
        "DemandPointer": DemandPointer,
        "DemandRevisionManifest": DemandRevisionManifest,
        "PatchSet": PatchSet,
        "Scenario": Scenario,
        "ScenarioVersion": ScenarioVersion,
        "CreateScenarioVersionRequest": CreateScenarioVersionRequest,
        "Run": Run,
        "CreateRunRequest": CreateRunRequest,
        "ResultManifest": ResultManifest,
        "RunMetrics": RunMetrics,
        "RunEvent": RunEvent,
        "TelemetrySample": TelemetrySample,
        "TrajectoryChunk": TrajectoryChunk,
        "ComparisonResult": ComparisonResult,
        "DeltaEntry": DeltaEntry,
        "ComparisonDisclosure": ComparisonDisclosure,
        "ComparisonLimitation": ComparisonLimitation,
        "ComparisonProvenanceEntry": ComparisonProvenanceEntry,
        "DemandTotalsEntry": DemandTotalsEntry,
        "PlanningProposal": PlanningProposal,
        "PlanningCandidate": PlanningCandidate,
        "CreatePlanningRequest": CreatePlanningRequest,
        "EvaluationReport": EvaluationReport,
        "EvaluationFinding": EvaluationFinding,
        "EvaluationReportSummary": EvaluationReportSummary,
        "EvaluationReportList": EvaluationReportList,
        "ProjectDeletionRecord": ProjectDeletionRecord,
        "CreateStudyAreaRequest": CreateStudyAreaRequest,
        "CreateScenarioRequest": CreateScenarioRequest,
        "CreateMembershipRequest": CreateMembershipRequest,
        "ApproveCandidateRequest": ApproveCandidateRequest,
        "FixtureBoundaryResponse": FixtureBoundaryResponse,
        "ZoneSetPointer": ZoneSetPointer,
        "DemandPointerView": DemandPointerView,
        "PresignedArtifact": PresignedArtifact,
        "PageQuery": PageQuery,
        "ZoneSetQuery": ZoneSetQuery,
        "ConversionSettings": ConversionSettings,
        "IdMapping": IdMapping,
        "TransitStopCatalogManifest": TransitStopCatalogManifest,
        "TransitStopCatalogStops": TransitStopCatalogStops,
        "FeatureIndex": FeatureIndex,
        "ProjectPage": ProjectPage,
        "AllowlistUserPage": AllowlistUserPage,
        "RunInputManifest": RunInputManifest,
        "CandidateIdMap": CandidateIdMap,
        "UnroutableTrips": UnroutableTrips,
        "RunnerFailureReport": RunnerFailureReport,
        "RunResultsView": RunResultsView,
        "CreateComparisonRequest": CreateComparisonRequest,
        "ComparisonSummary": ComparisonSummary,
        "ComparisonListResponse": ComparisonListResponse,
        "EdgeMetricItem": EdgeMetricItem,
        "EdgeMetrics": EdgeMetrics,
        "NetworkGeometry": NetworkGeometry,
        "RunPage": RunPage,
        "ScenarioPage": ScenarioPage,
        "CreateEvaluationRequest": CreateEvaluationRequest,
        "EvaluationRequestAccepted": EvaluationRequestAccepted,
        "EvaluationRequestView": EvaluationRequestView,
        "PlanningRequestAccepted": PlanningRequestAccepted,
        "PlanningRequestView": PlanningRequestView,
        "CreateScenarioResponse": CreateScenarioResponse,
        "StudyAreaPage": StudyAreaPage,
        "ZoneSetPage": ZoneSetPage,
        "ZoneSetWithManifest": ZoneSetWithManifest,
        "DemandRevisionPage": DemandRevisionPage,
        "DefaultDemandInputs": DefaultDemandInputs,
        "DefaultDemand": DefaultDemand,
        "SignalStateChunk": SignalStateChunk,
        "SidewalksFeatureCollection": SidewalksFeatureCollection,
        "HelperChatContext": HelperChatContext,
        "HelperChatRequest": HelperChatRequest,
        "HelperChatResponse": HelperChatResponse,
        "HelperMemoryRecord": HelperMemoryRecord,
        "HelperMemoryListRequest": HelperMemoryListRequest,
        "HelperMemoryListResponse": HelperMemoryListResponse,
        "HelperMemoryClearRequest": HelperMemoryClearRequest,
        "HelperMemoryClearResponse": HelperMemoryClearResponse,
        "HelperComputedChange": HelperComputedChange,
        "HelperReviewScenarioProposalAction": HelperReviewScenarioProposalAction,
        "HelperProposeScenarioEditAction": HelperProposeScenarioEditAction,
        "HelperAgentChatResponse": HelperAgentChatResponse,
        "RejectCandidateRequest": RejectCandidateRequest,
        "CandidateDecision": CandidateDecision,
        "HelperDelegateToPlanningAction": HelperDelegateToPlanningAction,
        "HelperDelegateToEvaluationAction": HelperDelegateToEvaluationAction,
        "HelperShowDelegationAction": HelperShowDelegationAction,
        "HelperDelegation": HelperDelegation,
        "RecommendationTarget": RecommendationTarget,
        "RecommendationItem": RecommendationItem,
        "Recommendation": Recommendation,
    }
)
__all__: Sequence[str] = (
    "CONTRACT_MODELS",
    "AllowlistUser",
    "ArtifactEntry",
    "ChangeRoleRequest",
    "CreateAllowlistUserRequest",
    "CreateDemandBuildRequest",
    "CreateProjectRequest",
    "CreateScenarioVersionRequest",
    "CreateZoneSetRequest",
    "DemandRequest",
    "DemandOdInputs",
    "DemandPointer",
    "PerClassCounts",
    "DemandSwitch",
    "DemandSwitchRequest",
    "DemandBuild",
    "DemandRevisionManifest",
    "ErrorEnvelope",
    "FieldError",
    "NetworkIdIndex",
    "NetworkRevisionManifest",
    "OdCell",
    "OdMatrix",
    "PatchSet",
    "Project",
    "ProjectMemberListResponse",
    "ProjectMemberView",
    "ProjectMembership",
    "Scenario",
    "ScenarioVersion",
    "StudyArea",
    "TimeProfile",
    "TrafficInput",
    "Zone",
    "ZoneInput",
    "ZoneSet",
    "ZoneSetManifest",
    "ArtifactChecksum",
    "CreateRunRequest",
    "ResultManifest",
    "Run",
    "RunCompletedEvent",
    "RunEvent",
    "RunMetrics",
    "RunProgressEvent",
    "RunStageEvent",
    "RunTelemetryEvent",
    "RunWarningEvent",
    "TelemetrySample",
    "TrajectoryChunk",
    "ComparisonResult",
    "DeltaEntry",
    "ComparisonDisclosure",
    "ComparisonLimitation",
    "ComparisonProvenanceEntry",
    "DemandTotalsEntry",
    "PlanningProposal",
    "PlanningCandidate",
    "CreatePlanningRequest",
    "EvaluationReport",
    "EvaluationFinding",
    "EvaluationReportSummary",
    "EvaluationReportList",
    "ProjectDeletionRecord",
    "CreateStudyAreaRequest",
    "CreateScenarioRequest",
    "CreateMembershipRequest",
    "ApproveCandidateRequest",
    "FixtureBoundaryResponse",
    "ZoneSetPointer",
    "DemandPointerView",
    "PresignedArtifact",
    "PageQuery",
    "ZoneSetQuery",
    "ConversionSettings",
    "IdMapping",
    "TransitStopCatalogManifest",
    "TransitStopCatalogStops",
    "FeatureIndex",
    "ProjectPage",
    "AllowlistUserPage",
    "RunPage",
    "ScenarioPage",
    "CreateEvaluationRequest",
    "EvaluationRequestAccepted",
    "EvaluationRequestView",
    "PlanningRequestAccepted",
    "PlanningRequestView",
    "CreateScenarioResponse",
    "StudyAreaPage",
    "ZoneSetPage",
    "ZoneSetWithManifest",
    "DemandRevisionPage",
    "HelperChatContext",
    "HelperChatRequest",
    "HelperChatResponse",
    "HelperMemoryRecord",
    "HelperMemoryListRequest",
    "HelperMemoryListResponse",
    "HelperMemoryClearRequest",
    "HelperMemoryClearResponse",
    "HelperComputedChange",
    "HelperReviewScenarioProposalAction",
    "HelperProposeScenarioEditAction",
    "HelperAgentChatResponse",
    "RejectCandidateRequest",
    "CandidateDecision",
    "HelperDelegateToPlanningAction",
    "HelperDelegateToEvaluationAction",
    "HelperShowDelegationAction",
    "HelperDelegation",
    "RecommendationTarget",
    "RecommendationItem",
    "Recommendation",
    "RunInputManifest",
    "CandidateIdMap",
    "UnroutableTrips",
    "RunnerFailureReport",
    "RunResultsView",
    "CreateComparisonRequest",
    "ComparisonSummary",
    "ComparisonListResponse",
    "EdgeMetricItem",
    "EdgeMetrics",
    "NetworkGeometry",
    "DefaultDemandInputs",
    "DefaultDemand",
    "SignalStateChunk",
    "SidewalksFeatureCollection",
    "ReportMismatch",
    "check_report_against_comparison",
    "is_newer_event",
    "raise_refinement_issues",
)
