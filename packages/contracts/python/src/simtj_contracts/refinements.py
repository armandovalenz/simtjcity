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
    SERVICE_REGION_BBOX_WGS84,
)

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
    ``NetworkRevisionManifest`` and, later, ``DemandRevisionManifest`` and ``ZoneSetManifest``.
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
