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
from simtj_contracts.helpers import is_project_deleting
from simtj_contracts.models import (
    AllowlistUser,
    ArtifactEntry,
    ChangeRoleRequest,
    CreateAllowlistUserRequest,
    CreateProjectRequest,
    CreateZoneSetRequest,
    ErrorEnvelope,
    FieldError,
    NetworkIdIndex,
    NetworkRevisionManifest,
    Project,
    ProjectMemberListResponse,
    ProjectMembership,
    ProjectMemberView,
    StudyArea,
    Zone,
    ZoneInput,
    ZoneSet,
    ZoneSetManifest,
)

__all__: list[str] = [
    "AUTHZ_REASON_ERROR_CODE",
    "AllowlistUser",
    "ArtifactEntry",
    "AuthzResult",
    "ChangeRoleRequest",
    "CreateAllowlistUserRequest",
    "CreateProjectRequest",
    "CreateZoneSetRequest",
    "ErrorEnvelope",
    "FieldError",
    "NetworkIdIndex",
    "NetworkRevisionManifest",
    "Project",
    "ProjectMemberListResponse",
    "ProjectMemberView",
    "ProjectMembership",
    "StudyArea",
    "Zone",
    "ZoneInput",
    "ZoneSet",
    "ZoneSetManifest",
    "authorize",
    "is_project_deleting",
    "resolve_role",
]
