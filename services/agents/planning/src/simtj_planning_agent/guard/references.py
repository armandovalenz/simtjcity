"""Reference resolution against the Network_Id_Index (Requirements 4.1, 4.2, 4.3)."""

from collections.abc import Mapping
from typing import Any

from simtj_contracts import NetworkIdIndex, check_patch_set_references

from simtj_planning_agent.limits import MAX_UNRESOLVED_IDS_RECORDED


class IndexRevisionMismatch(ValueError):
    """The index loaded is not for the revision the proposal is overlaid with: a bug, not a
    model fault, because ``baseNetworkRevisionId`` comes from the invocation context."""


def unresolved_references(
    candidate: Mapping[str, Any], base_network_revision_id: str, index: NetworkIdIndex
) -> tuple[tuple[str, ...], int]:
    """First unresolved IDs in operation order (at most 10, distinct) and the full count.

    Resolution is ``check_patch_set_references`` over the candidate's operations alone. No ID
    is substituted or repaired (4.3).
    """
    errors = check_patch_set_references(
        {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": base_network_revision_id,
            "operations": candidate["operations"],
        },
        index,
    )
    if any(e.code == "NETWORK_REVISION_MISMATCH" for e in errors):
        raise IndexRevisionMismatch("network id index revision differs from the context")
    ids: list[str] = []
    for error in errors:
        if error.unresolved_id is not None and error.unresolved_id not in ids:
            ids.append(error.unresolved_id)
    return tuple(ids[:MAX_UNRESOLVED_IDS_RECORDED]), len(errors)
