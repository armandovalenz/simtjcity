"""The Evaluation_Request item model and the item builders (design "Data Models", task 9.2).

Metadata only, under 16 KB (7.8). No prompt, model text, report content or token is an attribute.
Keys: ``PK = EVALREQ#<requestId>``, ``SK = META``; the Evaluation_Key and Report_List_Entry share
the ``EVALKEY#<comparisonId>`` partition (EA-2, EA-13). ``ProjectItemsPK`` (EA-22) is set on the
request, key and list items so project deletion can find them; the Idempotency_Record does not
carry it (it is keyed by caller, not project).
"""

from collections.abc import Mapping
from typing import Any, Final, Literal

from simtj_evaluation_agent.api.report_list import list_entry_sort_key
from simtj_evaluation_agent.contracts import project_items_partition_value
from simtj_evaluation_agent.keys import (  # noqa: F401 - re-exported for callers of items
    comparison_pk,
    evaluation_key_pk,
    evaluation_key_sk,
    idempotency_pk,
    project_pk,
    request_pk,
)
from simtj_evaluation_agent.models import StrictModel

RequestStatus = Literal["QUEUED", "RUNNING", "SUCCEEDED", "INSUFFICIENT_DATA", "FAILED"]


class EvaluationRequestItem(StrictModel):
    request_id: str
    project_id: str
    comparison_id: str | None
    goal: str | None
    locale: str
    status: RequestStatus
    created_at: str
    created_by: str
    correlation_id: str
    evaluation_key: str | None = None
    attempt: int = 0
    started_at: str | None = None
    finished_at: str | None = None
    report_id: str | None = None
    result_s3_key: str | None = None
    result_checksum: str | None = None
    insufficient_runs: tuple[dict[str, Any], ...] | None = None
    suggested_action: Literal["RERUN"] | None = None
    failure: dict[str, Any] | None = None
    failure_category: str | None = None
    guard_reject_reasons: tuple[str, ...] = ()
    model_id: str | None = None
    prompt_version: str | None = None
    tool_set_version: str | None = None
    usage: dict[str, int] | None = None


PROJECT_ITEMS_PK_ATTRIBUTE: Final = "ProjectItemsPK"
IDEMPOTENCY_TTL_SECONDS: Final = 24 * 60 * 60
_KEY_ATTRIBUTES: Final = frozenset({"PK", "SK", PROJECT_ITEMS_PK_ATTRIBUTE})


def _project_items(project_id: str) -> dict[str, str]:
    return {PROJECT_ITEMS_PK_ATTRIBUTE: project_items_partition_value(project_id=project_id)}


def evaluation_request_item(
    *,
    request_id: str,
    project_id: str,
    comparison_id: str | None,
    goal: str | None,
    locale: str,
    status: RequestStatus,
    created_at: str,
    created_by: str,
    correlation_id: str,
    evaluation_key: str | None = None,
    insufficient_runs: tuple[Mapping[str, Any], ...] | None = None,
) -> dict[str, Any]:
    """The admission item: ``QUEUED`` (attempt 0) or ``INSUFFICIENT_DATA`` for the 6.4 path."""
    item: dict[str, Any] = {
        "PK": request_pk(request_id),
        "SK": "META",
        **_project_items(project_id),
        "requestId": request_id,
        "projectId": project_id,
        "comparisonId": comparison_id,
        "goal": goal,
        "locale": locale,
        "status": status,
        "createdAt": created_at,
        "createdBy": created_by,
        "correlationId": correlation_id,
        "attempt": 0,
    }
    if evaluation_key is not None:
        item["evaluationKey"] = evaluation_key
    if insufficient_runs is not None:
        item["insufficientRuns"] = [dict(r) for r in insufficient_runs]
        item["suggestedAction"] = "RERUN"
        item["finishedAt"] = created_at
    return item


def evaluation_key_item(
    *,
    comparison_id: str,
    evaluation_key: str,
    project_id: str,
    request_id: str,
    report_id: str,
    result_s3_key: str,
    result_checksum: str,
    goal: str | None,
    locale: str,
    created_at: str,
) -> dict[str, Any]:
    return {
        "PK": evaluation_key_pk(comparison_id),
        "SK": evaluation_key_sk(evaluation_key),
        **_project_items(project_id),
        "projectId": project_id,
        "requestId": request_id,
        "reportId": report_id,
        "resultS3Key": result_s3_key,
        "resultChecksum": result_checksum,
        "goal": goal,
        "locale": locale,
        "createdAt": created_at,
    }


def report_list_entry_item(
    *,
    comparison_id: str,
    project_id: str,
    request_id: str,
    report_id: str,
    goal: str | None,
    locale: str,
    created_at: str,
) -> dict[str, Any]:
    """One entry per ``SUCCEEDED`` request, written in the transaction that sets it (EA-13)."""
    return {
        "PK": evaluation_key_pk(comparison_id),
        "SK": list_entry_sort_key(created_at, request_id),
        **_project_items(project_id),
        "projectId": project_id,
        "requestId": request_id,
        "reportId": report_id,
        "goal": goal,
        "locale": locale,
        "createdAt": created_at,
    }


def idempotency_record_item(
    *,
    sub: str,
    key: str,
    request_hash: str,
    status_code: int,
    response_body: Mapping[str, Any],
    created_at: str,
    expires_at: int,
) -> dict[str, Any]:
    """``COMPLETED`` record, 24 h TTL. No ``ProjectItemsPK``: keyed by caller (EA-22)."""
    return {
        "PK": idempotency_pk(sub),
        "SK": f"KEY#{key}",
        "requestHash": request_hash,
        "status": "COMPLETED",
        "statusCode": status_code,
        "responseBody": dict(response_body),
        "createdAt": created_at,
        "expiresAt": expires_at,
    }


def project_not_deleting_check(project_id: str) -> dict[str, Any]:
    """The ``ConditionCheck`` on ``PROJECT#<p>/META`` (EA-22)."""
    return {
        "Key": {"PK": project_pk(project_id), "SK": "META"},
        "ConditionExpression": (
            "attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)"
        ),
        "ExpressionAttributeValues": {":true": True},
    }


def strip_key_attributes(item: Mapping[str, Any]) -> dict[str, Any]:
    """The item without ``PK``, ``SK`` and ``ProjectItemsPK``."""
    return {k: v for k, v in item.items() if k not in _KEY_ATTRIBUTES}


def parse_request_item(raw: Mapping[str, Any]) -> EvaluationRequestItem:
    """Strict parse of a stored request; raises ``pydantic.ValidationError`` if corrupt."""
    return EvaluationRequestItem.model_validate(strip_key_attributes(raw))


def _value_size(value: Any) -> int:
    """DynamoDB item-size rules, rounded up where the exact figure depends on the value."""
    if value is None or isinstance(value, bool):
        return 1
    if isinstance(value, str):
        return len(value.encode("utf-8"))
    if isinstance(value, int | float):
        return 21  # a number takes at most 21 bytes
    if isinstance(value, Mapping):
        return 3 + sum(len(k.encode("utf-8")) + _value_size(v) + 1 for k, v in value.items())
    if isinstance(value, list | tuple):
        return 3 + sum(_value_size(v) + 1 for v in value)
    if isinstance(value, bytes):
        return len(value)
    raise TypeError(f"unsupported attribute type: {type(value).__name__}")


def item_size_bytes(item: Mapping[str, Any]) -> int:
    """Bytes of an item: attribute names plus values under DynamoDB size rules (7.8)."""
    return sum(len(name.encode("utf-8")) + _value_size(value) for name, value in item.items())
