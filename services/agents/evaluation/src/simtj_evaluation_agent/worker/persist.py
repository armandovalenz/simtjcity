"""Persistence: artifact first, claim second (task 11.5, Requirement 7, EA-6, EA-22).

1. Serialize the report and take its SHA-256.
2. ``PutObject`` with ``If-None-Match: *`` (7.2).
3. One transaction: ``RUNNING → SUCCEEDED``, the Evaluation_Key claim, the Report_List_Entry and
   the project not-deleting ``ConditionCheck`` (7.3, EA-13, EA-22).
4. A cancelled transaction is read in item order. Only a project-check cancellation deletes
   anything, and only the object this attempt wrote (7.10).
"""

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final, Literal

from simtj_contracts import evaluation_report_key

from simtj_evaluation_agent.contracts import EvaluationReport, canonical_json, to_wire
from simtj_evaluation_agent.items import (
    EvaluationRequestItem,
    evaluation_key_item,
    report_list_entry_item,
)
from simtj_evaluation_agent.keys import evaluation_key_pk, evaluation_key_sk, request_pk
from simtj_evaluation_agent.ports import (
    ObjectExists,
    ProjectCheck,
    Put,
    StoreUnavailable,
    TransactionCancelled,
    Update,
)
from simtj_evaluation_agent.worker.deps import WorkerDeps

PersistKind = Literal[
    "SUCCEEDED", "REUSED", "PERSIST_FAILED", "PROJECT_DELETING", "REQUEST_NOT_RUNNING"
]
_LOG_EVENT: Final = "evaluation.persist.outcome"
# Entry order in the persist transaction: update, key claim, list entry, project check.
_UPDATE, _KEY, _LIST, _CHECK = 0, 1, 2, 3


@dataclass(frozen=True)
class PersistResult:
    kind: PersistKind
    report_id: str | None = None


@dataclass(frozen=True)
class PersistInputs:
    """The attempt facts the transaction records (all metadata, no text)."""

    usage: Mapping[str, int]
    model_id: str
    prompt_version: str
    tool_set_version: str


def _log(deps: WorkerDeps, item: EvaluationRequestItem, category: str) -> None:
    deps.log(
        _LOG_EVENT,
        requestId=item.request_id,
        correlationId=item.correlation_id,
        projectId=item.project_id,
        failureCategory=category,
    )


def _delete_own_artifact(deps: WorkerDeps, item: EvaluationRequestItem, key: str) -> None:
    """The only ``DeleteObject`` call site: the key this attempt wrote, no ``VersionId`` (7.10)."""
    try:
        deps.artifacts.delete(key)
    except StoreUnavailable:
        _log(deps, item, "STRANDED_ARTIFACT")


def _list_entry(item: EvaluationRequestItem, report_id: str) -> dict[str, Any]:
    assert item.comparison_id is not None
    return report_list_entry_item(
        comparison_id=item.comparison_id,
        project_id=item.project_id,
        request_id=item.request_id,
        report_id=report_id,
        goal=item.goal,
        locale=item.locale,
        created_at=item.created_at,
    )


def reuse_report(
    item: EvaluationRequestItem, holder: Mapping[str, Any], deps: WorkerDeps
) -> PersistResult:
    """EA-6: the key is claimed, so this request points at the holder's report.

    One transaction writes the ``RUNNING → SUCCEEDED`` update, this request's list entry and
    the project check. No object was written by this request, so nothing is deleted.
    """
    values = {
        "status": "SUCCEEDED",
        "reportId": holder["reportId"],
        "resultS3Key": holder["resultS3Key"],
        "resultChecksum": holder["resultChecksum"],
        "finishedAt": deps.clock.now_iso(),
    }
    entries = [
        Update(request_pk(item.request_id), "META", values, ("RUNNING",)),
        Put(_list_entry(item, holder["reportId"])),
        ProjectCheck(item.project_id),
    ]
    try:
        deps.store.transact_write(entries)
    except TransactionCancelled as cancelled:
        if cancelled.reasons[-1] is not None:
            _log(deps, item, "PROJECT_DELETING")
            return PersistResult("PROJECT_DELETING")
        return PersistResult("REQUEST_NOT_RUNNING")
    except StoreUnavailable:
        return PersistResult("PERSIST_FAILED")
    return PersistResult("REUSED", holder["reportId"])


def persist(
    report: EvaluationReport,
    item: EvaluationRequestItem,
    inputs: PersistInputs,
    deps: WorkerDeps,
) -> PersistResult:
    assert item.comparison_id is not None and item.evaluation_key is not None
    report_id = report.report_id
    body = canonical_json(to_wire(report)).encode("utf-8")
    checksum = "sha256:" + hashlib.sha256(body).hexdigest()
    key = evaluation_report_key(project_id=item.project_id, report_id=report_id)
    try:
        deps.artifacts.put_if_absent(key, body)  # 1. artifact first (7.2)
    except (ObjectExists, StoreUnavailable):
        return PersistResult("PERSIST_FAILED")
    values = {
        "status": "SUCCEEDED",
        "reportId": report_id,
        "resultS3Key": key,
        "resultChecksum": checksum,
        "finishedAt": deps.clock.now_iso(),
        "modelId": inputs.model_id,
        "promptVersion": inputs.prompt_version,
        "toolSetVersion": inputs.tool_set_version,
        "usage": dict(inputs.usage),
    }
    entries = [
        Update(request_pk(item.request_id), "META", values, ("RUNNING",)),
        Put(
            evaluation_key_item(
                comparison_id=item.comparison_id,
                evaluation_key=item.evaluation_key,
                project_id=item.project_id,
                request_id=item.request_id,
                report_id=report_id,
                result_s3_key=key,
                result_checksum=checksum,
                goal=item.goal,
                locale=item.locale,
                created_at=item.created_at,
            )
        ),
        Put(_list_entry(item, report_id)),
        ProjectCheck(item.project_id),
    ]
    try:
        deps.store.transact_write(entries)  # 2. claim second (7.3)
    except TransactionCancelled as cancelled:
        return _after_cancellation(cancelled, item, key, deps)
    except StoreUnavailable:
        _log(deps, item, "STRANDED_ARTIFACT")
        return PersistResult("PERSIST_FAILED")
    return PersistResult("SUCCEEDED", report_id)


def _after_cancellation(
    cancelled: TransactionCancelled, item: EvaluationRequestItem, key: str, deps: WorkerDeps
) -> PersistResult:
    reasons = cancelled.reasons
    if len(reasons) > _CHECK and reasons[_CHECK] is not None:
        _delete_own_artifact(deps, item, key)  # 7.10: project check failed
        _log(deps, item, "PROJECT_DELETING")
        return PersistResult("PROJECT_DELETING")
    if len(reasons) > _UPDATE and reasons[_UPDATE] is not None:
        _log(deps, item, "STRANDED_ARTIFACT")  # 7.4: the object stays, hidden
        return PersistResult("REQUEST_NOT_RUNNING")
    if len(reasons) > _KEY and reasons[_KEY] is not None:
        _log(deps, item, "STRANDED_ARTIFACT")
        assert item.comparison_id is not None and item.evaluation_key is not None
        try:
            holder = deps.store.get_item(
                evaluation_key_pk(item.comparison_id), evaluation_key_sk(item.evaluation_key)
            )
        except StoreUnavailable:
            return PersistResult("PERSIST_FAILED")
        if holder is None:
            return PersistResult("PERSIST_FAILED")
        return reuse_report(item, holder, deps)
    _log(deps, item, "STRANDED_ARTIFACT")
    return PersistResult("PERSIST_FAILED")
