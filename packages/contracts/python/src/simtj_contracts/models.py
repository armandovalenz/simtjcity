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
from types import MappingProxyType
from typing import Self

from pydantic import ValidationError, model_validator
from pydantic_core import InitErrorDetails, PydanticCustomError

try:  # pydantic >= 2.11 exposes the MISSING sentinel used by the generated models.
    from pydantic import MISSING
except ImportError:  # pragma: no cover - pinned pydantic exports MISSING
    from pydantic_core import PydanticUndefined as MISSING  # type: ignore[attr-defined,assignment]

from simtj_contracts import refinements
from simtj_contracts._base import ContractModel
from simtj_contracts._generated import models as _gen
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


class AllowlistUser(_gen.AllowlistUser):
    """``AllowlistUser`` with RF-26: the email local part is at most 64 characters (23.27)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, refinements.check_email_local_part(self.email))
        return self


class CreateAllowlistUserRequest(_gen.CreateAllowlistUserRequest):
    """``CreateAllowlistUserRequest`` with RF-26: the email local part is at most 64 (23.27)."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, refinements.check_email_local_part(self.email))
        return self


# ---------------------------------------------------------------------------
# Project, study area, network (Requirement 9)
# ---------------------------------------------------------------------------

# No refinements: re-exported unchanged. `Project.deleting` is optional with no
# default; an absent value means "not deleting", read through
# ``is_project_deleting`` (26.12, DC-18). ``CreateProjectRequest`` holds only
# ``name`` and rejects any other property (1.8, 26.13).
Project = _gen.Project
CreateProjectRequest = _gen.CreateProjectRequest


class StudyArea(_gen.StudyArea):
    """``StudyArea`` with RF-12: service region, bbox-equals-extent and status couplings."""

    @model_validator(mode="after")
    def _refine(self) -> Self:
        ring = [tuple(position) for position in self.boundary.coordinates[0]]
        raise_refinement_issues(
            type(self).__name__,
            refinements.check_study_area(
                status=self.status,
                boundary_ring=ring,
                bbox=self.bbox_wgs84,
                has_network_revision_id=self.network_revision_id is not MISSING,
                has_failure=self.failure is not MISSING,
            ),
        )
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


# Registered Contract name -> public model, same names as TS ``CONTRACTS``.
CONTRACT_MODELS: Mapping[str, type[ContractModel]] = MappingProxyType(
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
    }
)

__all__: Sequence[str] = (
    "CONTRACT_MODELS",
    "AllowlistUser",
    "ArtifactEntry",
    "ChangeRoleRequest",
    "CreateAllowlistUserRequest",
    "CreateProjectRequest",
    "ErrorEnvelope",
    "FieldError",
    "NetworkIdIndex",
    "NetworkRevisionManifest",
    "Project",
    "ProjectMemberListResponse",
    "ProjectMemberView",
    "ProjectMembership",
    "StudyArea",
    "raise_refinement_issues",
)
