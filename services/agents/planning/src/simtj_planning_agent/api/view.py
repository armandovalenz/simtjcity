"""Status view of a Planning_Request (Requirements 5.1, 5.5, 6.6; design PA-11).

``effective_view`` decides what a ``GET`` may show. Only ``SUCCEEDED`` reads the artifact, so a
queued, running or failed request never carries a candidate, rationale or model text (5.5).
A request stuck in ``QUEUED`` or ``RUNNING`` for more than ``PLANNING_REQUEST_TIMEOUT_SECONDS``
is reported ``FAILED`` / ``SERVICE_UNAVAILABLE``, and the handler persists that derived state
with a conditional update so a late worker cannot then succeed (PA-11). Pure: ``now`` is a
parameter.
"""

from dataclasses import dataclass
from datetime import datetime

from simtj_contracts import (
    ErrorEnvelope,
    PlanningProposal,
    PlanningRequestView,
    parse_contract,
    to_wire,
)

from simtj_planning_agent.api.models import PlanningRequestItem
from simtj_planning_agent.limits import PLANNING_REQUEST_TIMEOUT_SECONDS
from simtj_planning_agent.worker.policy import failure_envelope


@dataclass(frozen=True, slots=True)
class ViewDecision:
    status: str
    failure: ErrorEnvelope | None
    read_artifact: bool
    persist_failed: bool


def _parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value)


def effective_view(item: PlanningRequestItem, now: datetime) -> ViewDecision:
    """Status, failure and whether to read the artifact, for ``item`` at ``now``.

    Age is measured from ``startedAt`` for a ``RUNNING`` request (6.6: "stays RUNNING longer
    than") and from ``createdAt`` for a ``QUEUED`` one (a lost worker invocation). Strictly
    older than the timeout is stale, so exactly 300 s is not.
    """
    if item.status == "SUCCEEDED":
        return ViewDecision("SUCCEEDED", None, True, False)
    if item.status == "FAILED":
        return ViewDecision("FAILED", item.failure, False, False)
    reference = item.started_at if item.status == "RUNNING" and item.started_at else item.created_at
    age = (now - _parse_time(reference)).total_seconds()
    if age > PLANNING_REQUEST_TIMEOUT_SECONDS:
        failure = failure_envelope("REQUEST_TIMEOUT", item.locale, item.correlation_id)
        return ViewDecision("FAILED", failure, False, True)
    return ViewDecision(item.status, None, False, False)


def to_view(
    item: PlanningRequestItem,
    decision: ViewDecision,
    proposal: PlanningProposal | None = None,
) -> PlanningRequestView:
    """Build the contract view. ``proposal`` only for ``SUCCEEDED``, ``failure`` only for
    ``FAILED`` (the contract enforces both couplings)."""
    wire: dict[str, object] = {
        "requestId": item.request_id,
        "projectId": item.project_id,
        "scenarioId": item.scenario_id,
        "sourceScenarioVersionId": item.source_scenario_version_id,
        "goal": item.goal,
        "locale": item.locale,
        "status": decision.status,
        "correlationId": item.correlation_id,
        "createdAt": item.created_at,
    }
    if item.started_at is not None:
        wire["startedAt"] = item.started_at
    if item.finished_at is not None:
        wire["finishedAt"] = item.finished_at
    if decision.status == "SUCCEEDED" and proposal is not None:
        wire["proposal"] = to_wire(proposal)
    if decision.status == "FAILED" and decision.failure is not None:
        wire["failure"] = to_wire(decision.failure)
    if item.usage is not None:
        wire["usage"] = item.usage.model_dump(by_alias=True)
    result = parse_contract("PlanningRequestView", wire)
    if not result.ok or not isinstance(result.value, PlanningRequestView):
        raise ValueError("planning request view violates its contract")
    return result.value
