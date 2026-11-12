"""Caller role resolution and access decisions (task 2.5, Requirement 17).

The role comes only from the validated token claim ``cognito:groups`` (1.6). Nothing here reads a
header, query string or body, and ``createdBy`` is never a parameter (17.8).
"""

import re
from collections.abc import Mapping
from typing import Any, Literal, NamedTuple

from simtj_evaluation_agent.contracts import (
    AUTHZ_REASON_ERROR_CODE,
    ContractIssues,
    authorize,
    resolve_role,
    to_error_envelope,
)

Permission = Literal["evaluation.request", "evaluation.view", "comparison.create"]
_GROUP_SPLIT = re.compile(r"[\s,]+")


class AccessOutcome(NamedTuple):
    allowed: bool
    status: int | None  # 403 | 404 when denied
    code: str | None  # FORBIDDEN | NOT_FOUND


ALLOWED = AccessOutcome(True, None, None)
_FORBIDDEN = AccessOutcome(False, 403, "FORBIDDEN")
_NOT_FOUND = AccessOutcome(False, 404, "NOT_FOUND")


def _groups(raw: Any) -> list[str]:
    if isinstance(raw, list | tuple):
        return [g for g in raw if isinstance(g, str)]
    if isinstance(raw, str):
        # API Gateway HTTP API renders a list claim as "[a b]" or "a,b".
        return [g for g in _GROUP_SPLIT.split(raw.strip().strip("[]")) if g]
    return []


def caller_role(claims: Mapping[str, Any]) -> str | None:
    """Highest Role in ``cognito:groups``, else ``None`` (also for values outside the role set)."""
    return resolve_role(_groups(claims.get("cognito:groups")))


def decide_access(
    role: str | None, permission: Permission, is_project_member: bool, project_exists: bool
) -> AccessOutcome:
    """403 for a missing role (17.6); 404 for a missing, deleting or hidden project (17.7).

    ``project_exists`` is false for an absent or ``deleting`` Project item (EA-22).
    """
    if role is None:
        return _FORBIDDEN
    if not project_exists:
        return _NOT_FOUND
    result = authorize(
        role=role,
        permission=permission,
        is_project_member=is_project_member,
        is_run_creator=False,
    )
    if result["allowed"]:
        return ALLOWED
    code = AUTHZ_REASON_ERROR_CODE[result["reason"]]  # type: ignore[index]
    return _NOT_FOUND if code == "NOT_FOUND" else _FORBIDDEN


def not_found_envelope(correlation_id: str) -> Any:
    """The single 404 body for every hidden, missing or deleting resource (1.5, 17.7)."""
    return to_error_envelope(ContractIssues(code="NOT_FOUND", field_errors=()), correlation_id)


def forbidden_envelope(correlation_id: str) -> Any:
    return to_error_envelope(ContractIssues(code="FORBIDDEN", field_errors=()), correlation_id)
