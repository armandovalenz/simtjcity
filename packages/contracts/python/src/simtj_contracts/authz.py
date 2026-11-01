"""The Authorizer and Role_Resolver in Python (Requirement 23.10-23.19; design "Access
control"). Pure twins of the TS ``authorize`` and ``resolveRole``: no I/O, clock or
environment access (23.16), reading roles, permissions and the matrix from the generated
constants (``_generated/constants.py``) so TS and Python grant and deny identically.
"""

from typing import Literal, TypedDict

from simtj_contracts._generated.constants import (
    AUTHZ_REASON_ERROR_CODE,
    PERMISSION_MATRIX,
    ROLE_RANK,
    ROLES,
)

__all__ = [
    "AUTHZ_REASON_ERROR_CODE",
    "AuthzResult",
    "authorize",
    "resolve_role",
]

type Role = Literal["simtj-admin", "simtj-scenario-admin", "simtj-scenario-runner", "simtj-player"]
type AuthzReason = Literal["ROLE_DENIED", "NOT_A_MEMBER", "NOT_RUN_CREATOR"]


class AuthzResult(TypedDict):
    """``{ "allowed", "reason" }`` of one authorization decision (23.10).

    ``reason`` is ``None`` when allowed, else one of the three deny reasons.
    """

    allowed: bool
    reason: AuthzReason | None


def resolve_role(groups: list[str] | tuple[str, ...]) -> Role | None:
    """Highest-ranked Role present in a list of Cognito group names, or ``None``.

    Names that are not a Role value are ignored; an empty list or a list with no Role value
    returns ``None`` (23.17, 23.18).
    """
    best: str | None = None
    for name in groups:
        if name in ROLES and (best is None or ROLE_RANK[name] > ROLE_RANK[best]):
            best = name
    return best  # type: ignore[return-value]


def authorize(
    *,
    role: Role | str | None,
    permission: str,
    is_project_member: bool,
    is_run_creator: bool,
) -> AuthzResult:
    """Decide access in the fixed order of design "Access control".

    1. ``role`` None -> ``ROLE_DENIED`` (23.15).
    2. non-admin and not a member -> ``NOT_A_MEMBER`` (23.12).
    3. grant ``DENY`` -> ``ROLE_DENIED`` (23.13).
    4. grant ``ALLOW_IF_RUN_CREATOR`` and not the creator -> ``NOT_RUN_CREATOR`` (23.14).
    5. otherwise allowed.

    Admin skips step 2 and decides from the matrix alone (23.11); membership is checked
    before the grant, so a non-member always gets ``NOT_FOUND`` (23.19).
    """
    if role is None:
        return {"allowed": False, "reason": "ROLE_DENIED"}
    if role != "simtj-admin" and not is_project_member:
        return {"allowed": False, "reason": "NOT_A_MEMBER"}
    grant = PERMISSION_MATRIX[role][permission]
    if grant == "DENY":
        return {"allowed": False, "reason": "ROLE_DENIED"}
    if grant == "ALLOW_IF_RUN_CREATOR" and not is_run_creator:
        return {"allowed": False, "reason": "NOT_RUN_CREATOR"}
    return {"allowed": True, "reason": None}
