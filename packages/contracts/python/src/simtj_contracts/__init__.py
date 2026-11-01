"""simtj-contracts: Python twin of @simtj/contracts.

Only public models (generated classes plus their refinement validators) are re-exported
here, so callers cannot reach a model without its refinements. Contract families are
added to ``__all__`` as they land.
"""

from simtj_contracts.authz import (
    AUTHZ_REASON_ERROR_CODE,
    AuthzResult,
    authorize,
    resolve_role,
)
from simtj_contracts.models import (
    AllowlistUser,
    ChangeRoleRequest,
    CreateAllowlistUserRequest,
    ErrorEnvelope,
    FieldError,
    ProjectMemberListResponse,
    ProjectMembership,
    ProjectMemberView,
)

__all__: list[str] = [
    "AUTHZ_REASON_ERROR_CODE",
    "AllowlistUser",
    "AuthzResult",
    "ChangeRoleRequest",
    "CreateAllowlistUserRequest",
    "ErrorEnvelope",
    "FieldError",
    "ProjectMemberListResponse",
    "ProjectMemberView",
    "ProjectMembership",
    "authorize",
    "resolve_role",
]
