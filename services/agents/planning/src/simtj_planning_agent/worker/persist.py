"""Persistence of a kept proposal (Requirement 10; design "Persistence", PA-4, PA-20).

1. ``canonical_json(to_wire(proposal))`` and ``resultChecksum = 'sha256:' + hex``.
2. ``put_if_absent(aiResultKey(projectId, requestId))``: never overwrite (10.1).
3. One transaction: ``RUNNING -> SUCCEEDED`` with the result fields, the Proposal_Pointer, and a
   ``ConditionCheck`` that the project exists and is not deleting.
4. Cancellation by entry. Project deleting: delete the object this worker wrote (that key only)
   and leave the status alone. Status no longer ``RUNNING``: the object stays, hidden, and the
   outcome is ``STRANDED_ARTIFACT`` (10.3). Anything else: ``PERSIST_FAILED``.

The worker never merges candidate operations with the source version's (16.5).
"""

import hashlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

from simtj_contracts import PlanningProposal, ai_result_key, to_wire
from simtj_contracts.canonical_json import canonical_json

from simtj_planning_agent.api.models import PlanningRequestItem
from simtj_planning_agent.api.store import (
    iso,
    project_not_deleting_check,
    proposal_pointer_item,
    put_new,
    request_key,
)
from simtj_planning_agent.ports import (
    ArtifactExists,
    ArtifactStore,
    ArtifactWriteFailed,
    Cond,
    PlanningStore,
    StoreUnavailable,
    TransactionCancelled,
    Update,
)

ENTRY_STATUS = 0
ENTRY_POINTER = 1
ENTRY_PROJECT = 2

type PersistOutcome = Literal[
    "SUCCEEDED", "STRANDED_ARTIFACT", "PROJECT_DELETING", "PERSIST_FAILED"
]


@dataclass(frozen=True, slots=True)
class PersistResult:
    outcome: PersistOutcome
    result_key: str | None = None
    checksum: str | None = None


def proposal_artifact(proposal: PlanningProposal) -> tuple[bytes, str]:
    """The artifact bytes and their ``sha256:`` checksum."""
    body = canonical_json(to_wire(proposal)).encode("utf-8")
    return body, "sha256:" + hashlib.sha256(body).hexdigest()


def persist(
    *,
    store: PlanningStore,
    artifacts: ArtifactStore,
    item: PlanningRequestItem,
    proposal: PlanningProposal,
    result_fields: Mapping[str, Any],
    now: datetime,
) -> PersistResult:
    """Steps 1 to 4. ``result_fields`` holds rejections, usage, modelId, promptVersion and
    toolSetVersion (7.4), written in the same update as ``SUCCEEDED``."""
    key = ai_result_key(project_id=item.project_id, request_id=item.request_id)
    body, checksum = proposal_artifact(proposal)
    try:
        artifacts.put_if_absent(key, body)
    except (ArtifactExists, ArtifactWriteFailed):
        return PersistResult("PERSIST_FAILED")
    entries = [
        Update(
            key=request_key(item.request_id),
            set={
                "status": "SUCCEEDED",
                "resultS3Key": key,
                "resultChecksum": checksum,
                "finishedAt": iso(now),
                **result_fields,
            },
            condition=Cond("attr_eq", "status", "RUNNING"),
        ),
        put_new(
            proposal_pointer_item(
                proposal_id=proposal.proposal_id,
                project_id=item.project_id,
                scenario_id=item.scenario_id,
                request_id=item.request_id,
                result_s3_key=key,
                result_checksum=checksum,
            )
        ),
        project_not_deleting_check(item.project_id),
    ]
    try:
        store.transact(entries)
    except TransactionCancelled as cancelled:
        return _on_cancel(cancelled.reasons, artifacts, key)
    except StoreUnavailable:
        return PersistResult("PERSIST_FAILED", key, checksum)
    return PersistResult("SUCCEEDED", key, checksum)


def _on_cancel(reasons: Sequence[str | None], artifacts: ArtifactStore, key: str) -> PersistResult:
    failed = {i for i, reason in enumerate(reasons) if reason is not None}
    if ENTRY_PROJECT in failed:
        # A deleting project gets nothing new: remove this worker's own object (PA-20). This is
        # checked first so a project being deleted never keeps a stranded object either.
        try:
            artifacts.delete(key)
        except ArtifactWriteFailed:
            pass  # the project deletion sweep removes the project's prefix
        return PersistResult("PROJECT_DELETING", key)
    if ENTRY_STATUS in failed:
        return PersistResult("STRANDED_ARTIFACT", key)
    return PersistResult("PERSIST_FAILED", key)
