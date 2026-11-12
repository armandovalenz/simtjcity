"""Status view of an Evaluation_Request (task 7.2, Requirements 6.6, 7.4, 9.5 to 9.7, EA-15).

``effective_view`` decides what ``GET`` reports; ``to_view`` builds the ``EvaluationRequestView``.
Only a ``SUCCEEDED`` request carries a report. A ``QUEUED``, ``RUNNING`` or ``FAILED`` view carries
no finding, narrative or partial model text.
"""

import hashlib
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final

from simtj_evaluation_agent.api.responses import ApiResponse, error_response
from simtj_evaluation_agent.contracts import (
    EvaluationReport,
    EvaluationRequestView,
    load_json,
    parse_contract,
    to_wire,
)
from simtj_evaluation_agent.items import EvaluationRequestItem, parse_request_item, request_pk
from simtj_evaluation_agent.limits import EVALUATION_REQUEST_TIMEOUT_SECONDS
from simtj_evaluation_agent.ports import (
    ArtifactReader,
    ConditionFailed,
    EvaluationStore,
    StoreUnavailable,
)
from simtj_evaluation_agent.worker.policy import failure_envelope

INSUFFICIENT_DATA_MESSAGE: Final = (
    "Some runs are missing, failed or unverified. Rerun them and request the evaluation again."
)


@dataclass(frozen=True)
class ViewDecision:
    status: str
    failure: dict[str, Any] | None
    read_artifact: bool
    persist_failed: bool


def _parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)


def effective_view(item: EvaluationRequestItem, now: datetime) -> ViewDecision:
    """``QUEUED`` or ``RUNNING`` older than the request timeout is reported ``FAILED`` (EA-15)."""
    if item.status in ("QUEUED", "RUNNING"):
        started = item.started_at if item.status == "RUNNING" and item.started_at else None
        age = (now.astimezone(UTC) - _parse_time(started or item.created_at)).total_seconds()
        if age > EVALUATION_REQUEST_TIMEOUT_SECONDS:
            envelope = failure_envelope("REQUEST_TIMEOUT", item.correlation_id)
            return ViewDecision("FAILED", to_wire(envelope), False, True)
    return ViewDecision(item.status, item.failure, item.status == "SUCCEEDED", False)


def to_view(
    item: EvaluationRequestItem,
    decision: ViewDecision,
    report: EvaluationReport | None = None,
) -> EvaluationRequestView:
    """Build the view for ``decision.status``; raises ``ValueError`` if it breaks the Contract."""
    view: dict[str, Any] = {
        "requestId": item.request_id,
        "projectId": item.project_id,
        "comparisonId": item.comparison_id,
        "goal": item.goal,
        "locale": item.locale,
        "status": decision.status,
        "correlationId": item.correlation_id,
        "createdAt": item.created_at,
    }
    if item.started_at:
        view["startedAt"] = item.started_at
    if item.finished_at and decision.status == item.status:
        view["finishedAt"] = item.finished_at
    if decision.status == "SUCCEEDED" and report is not None:
        view["report"] = to_wire(report)
        if item.usage:
            view["usage"] = dict(item.usage)
    if decision.status == "FAILED" and decision.failure is not None:
        view["failure"] = decision.failure
    if decision.status == "INSUFFICIENT_DATA":
        view["insufficientRuns"] = [dict(r) for r in item.insufficient_runs or ()]
        view["suggestedAction"] = "RERUN"
        view["message"] = INSUFFICIENT_DATA_MESSAGE
    parsed = parse_contract("EvaluationRequestView", view)
    if not parsed.ok:
        raise ValueError("view does not satisfy the EvaluationRequestView contract")
    return parsed.value  # type: ignore[return-value]


def _internal(correlation_id: str) -> ApiResponse:
    return error_response("INTERNAL_ERROR", correlation_id)


def _load_report(item: EvaluationRequestItem, artifacts: ArtifactReader) -> EvaluationReport | None:
    """The stored report after the checksum and Contract checks (7.5, 7.6); ``None`` on failure."""
    if not item.result_s3_key or not item.result_checksum:
        return None
    try:
        raw = artifacts.get(item.result_s3_key)
    except StoreUnavailable:
        return None
    if raw is None or f"sha256:{hashlib.sha256(raw).hexdigest()}" != item.result_checksum:
        return None
    try:
        document = load_json(raw)
    except ValueError:
        return None
    parsed = parse_contract("EvaluationReport", document)
    return parsed.value if parsed.ok else None  # type: ignore[return-value]


def read_request(
    store: EvaluationStore,
    artifacts: ArtifactReader,
    project_id: str,
    request_id: str,
    now: datetime,
    correlation_id: str,
) -> ApiResponse:
    """``GET …/{requestId}`` after the access check (task 10.3, 17.4, 17.5).

    A missing item, or one of another project, is the shared 404. A ``SUCCEEDED`` request returns
    its report only after the SHA-256 and the Contract both pass; otherwise 500 with no content.
    """
    try:
        raw = store.get_item(request_pk(request_id), "META")
        if raw is None or raw.get("projectId") != project_id:
            return error_response("NOT_FOUND", correlation_id)
        try:
            item = parse_request_item(raw)
        except ValueError:
            return _internal(correlation_id)
        decision = effective_view(item, now)
        if decision.persist_failed:
            decision, item = _persist_stale_failure(store, item, decision, now)
        report: EvaluationReport | None = None
        if decision.read_artifact:
            report = _load_report(item, artifacts)
            if report is None:
                return _internal(correlation_id)
        try:
            view = to_view(item, decision, report)
        except ValueError:
            return _internal(correlation_id)
        return ApiResponse(200, to_wire(view))
    except StoreUnavailable:
        return error_response("SERVICE_UNAVAILABLE", correlation_id)


def _persist_stale_failure(
    store: EvaluationStore,
    item: EvaluationRequestItem,
    decision: ViewDecision,
    now: datetime,
) -> tuple[ViewDecision, EvaluationRequestItem]:
    """EA-15: write ``QUEUED|RUNNING → FAILED``. A lost race re-reads the winner's state."""
    stamp = now.astimezone(UTC)
    values = {
        "status": "FAILED",
        "failure": decision.failure,
        "failureCategory": "REQUEST_TIMEOUT",
        "finishedAt": stamp.strftime("%Y-%m-%dT%H:%M:%S.") + f"{stamp.microsecond // 1000:03d}Z",
    }
    try:
        store.update_item(
            request_pk(item.request_id), "META", values, expect_status=("QUEUED", "RUNNING")
        )
    except ConditionFailed:
        raw = store.get_item(request_pk(item.request_id), "META")
        if raw is not None:
            current = parse_request_item(raw)
            return effective_view(current, now), current
    return decision, item
