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
    }
)

__all__: Sequence[str] = (
    "CONTRACT_MODELS",
    "AllowlistUser",
    "ChangeRoleRequest",
    "CreateAllowlistUserRequest",
    "ErrorEnvelope",
    "FieldError",
    "ProjectMemberListResponse",
    "ProjectMemberView",
    "ProjectMembership",
    "raise_refinement_issues",
)
