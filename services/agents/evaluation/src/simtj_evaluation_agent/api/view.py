"""Status view of an Evaluation_Request (task 7.2, Requirements 6.6, 7.4, 9.5 to 9.7, EA-15).

``effective_view`` decides what ``GET`` reports; ``to_view`` builds the ``EvaluationRequestView``.
Only a ``SUCCEEDED`` request carries a report. A ``QUEUED``, ``RUNNING`` or ``FAILED`` view carries
no finding, narrative or partial model text.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final

from simtj_evaluation_agent.contracts import (
    EvaluationReport,
    EvaluationRequestView,
    parse_contract,
    to_wire,
)
from simtj_evaluation_agent.items import EvaluationRequestItem
from simtj_evaluation_agent.limits import EVALUATION_REQUEST_TIMEOUT_SECONDS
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
