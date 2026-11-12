"""Access decision for the planning endpoints (design "Access decision"; Requirement 15).

A thin wrapper over the contract Authorizer. The caller's role comes only from the verified
``cognito:groups`` claim (1.12, 15.5). ``createdBy`` is never a parameter (1.13, 5.9).
"""

from collections.abc import Mapping
from typing import Any, NamedTuple

from simtj_contracts import (
    AUTHZ_REASON_ERROR_CODE,
    ContractIssues,
    ErrorEnvelope,
    authorize,
    resolve_role,
    to_error_envelope,
)

from simtj_planning_agent.contract_refs import ROLES

# The permission that gates both planning endpoints.
PLANNING_PERMISSION = "proposal.request"


class AccessOutcome(NamedTuple):
    allowed: bool
    status: int | None  # 403 or 404 when denied
    code: str | None  # 'FORBIDDEN' | 'NOT_FOUND'


_HTTP_STATUS = {"FORBIDDEN": 403, "NOT_FOUND": 404}
ALLOWED = AccessOutcome(True, None, None)


def _groups(claims: Mapping[str, Any]) -> list[str]:
    """``cognito:groups`` as a list of strings; any other shape yields an empty list."""
    raw = claims.get("cognito:groups")
    if isinstance(raw, str):
        # API Gateway can deliver a one-element group claim as a bare string.
        stripped = raw.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            stripped = stripped[1:-1]
        return [part.strip() for part in stripped.replace(",", " ").split() if part.strip()]
    if isinstance(raw, (list, tuple)):
        return [item for item in raw if isinstance(item, str)]
    return []


def caller_role(claims: Mapping[str, Any]) -> str | None:
    """Highest-ranked Role in ``cognito:groups``; ``None`` when absent or not a Role value."""
    return resolve_role(_groups(claims))


def decide_access(
    role: str | None,
    permission: str,
    is_project_member: bool,
    project_exists: bool,
) -> AccessOutcome:
    """Authorize ``permission`` for ``role`` on one project.

    ``project_exists`` is false when the project's META item is absent or has
    ``deleting = true`` (PA-20), so a project under deletion answers like a missing one.
    A null role gives 403 because ``authorize`` checks the role first (15.4).
    """
    if role is not None and role not in ROLES:
        role = None  # a value outside the four Roles is no role (15.4); authorize would raise
    if role is not None and not project_exists:
        # A missing or deleting project is never a Visible_Project, whatever the role and any
        # leftover MEMBER# item say: the shared 404 (15.3, PA-20).
        return AccessOutcome(False, 404, "NOT_FOUND")
    result = authorize(
        role=role,
        permission=permission,
        is_project_member=is_project_member,
        is_run_creator=False,
    )
    if not result["allowed"]:
        code = AUTHZ_REASON_ERROR_CODE[result["reason"]]  # type: ignore[index]
        return AccessOutcome(False, _HTTP_STATUS[code], code)
    if not project_exists:
        return AccessOutcome(False, 404, "NOT_FOUND")
    return ALLOWED


def _envelope(code: str, correlation_id: str) -> ErrorEnvelope:
    return to_error_envelope(ContractIssues(code=code, field_errors=()), correlation_id)


def not_found_envelope(correlation_id: str) -> ErrorEnvelope:
    """The one 404 body: missing, hidden, deleting and cross-project cases look identical."""
    return _envelope("NOT_FOUND", correlation_id)


def forbidden_envelope(correlation_id: str) -> ErrorEnvelope:
    """The one 403 body."""
    return _envelope("FORBIDDEN", correlation_id)
