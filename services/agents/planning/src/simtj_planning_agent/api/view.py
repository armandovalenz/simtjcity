"""Status view of a Planning_Request (Requirements 5.1, 5.5, 6.6, 10.3, 10.4; design PA-11).

``effective_view`` decides what a ``GET`` may show. Only ``SUCCEEDED`` reads the artifact, so a
queued, running or failed request never carries a candidate, rationale or model text (5.5).
A request stuck in ``QUEUED`` or ``RUNNING`` for more than ``PLANNING_REQUEST_TIMEOUT_SECONDS``
is reported ``FAILED`` / ``SERVICE_UNAVAILABLE``, and ``read_request`` persists that derived
state with a conditional update so a late worker cannot then succeed (PA-11). Pure: ``now`` is
a parameter and every read or write goes through a port.
"""

import hashlib
from dataclasses import dataclass
from datetime import datetime

from simtj_contracts import (
    ErrorEnvelope,
    PlanningProposal,
    PlanningRequestView,
    load_json,
    parse_contract,
    to_wire,
)

from simtj_planning_agent.api.admission import AdmitResult, error_result, not_found_result
from simtj_planning_agent.api.models import PlanningRequestItem
from simtj_planning_agent.api.store import CorruptItem, iso, load_planning_request, request_key
from simtj_planning_agent.limits import PLANNING_REQUEST_TIMEOUT_SECONDS
from simtj_planning_agent.ports import (
    ArtifactReader,
    Cond,
    ConditionFailed,
    PlanningStore,
    StoreUnavailable,
    Update,
)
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


# --------------------------------------------------------------------------- GET path (8.5)


def _internal_error(correlation_id: str) -> AdmitResult:
    return error_result("INTERNAL_ERROR", correlation_id)


def _persist_stale_failure(
    store: PlanningStore, item: PlanningRequestItem, decision: ViewDecision, now: datetime
) -> bool:
    """``QUEUED|RUNNING -> FAILED`` as a conditional write (PA-11). False if it lost a race."""
    assert decision.failure is not None
    try:
        store.update(
            Update(
                key=request_key(item.request_id),
                set={
                    "status": "FAILED",
                    "finishedAt": iso(now),
                    "failure": to_wire(decision.failure),
                    "failureCategory": "REQUEST_TIMEOUT",
                },
                condition=Cond("attr_in", "status", ("QUEUED", "RUNNING")),
            )
        )
    except ConditionFailed:
        return False
    except StoreUnavailable:
        return True  # the derived state is still reported; the next GET retries the write
    return True


def _read_proposal(artifacts: ArtifactReader, item: PlanningRequestItem) -> PlanningProposal | None:
    """The stored proposal, or ``None`` on a missing object, checksum mismatch or bad schema."""
    if item.result_s3_key is None or item.result_checksum is None:
        return None
    try:
        raw = artifacts.get(item.result_s3_key)
    except Exception:  # every read failure is the same 500, and no detail leaks
        return None
    if "sha256:" + hashlib.sha256(raw).hexdigest() != item.result_checksum:
        return None
    try:
        parsed = parse_contract("PlanningProposal", load_json(raw))
    except ValueError:
        return None
    if not parsed.ok or not isinstance(parsed.value, PlanningProposal):
        return None
    return parsed.value


def _load(raw_item: dict[str, object] | None, project_id: str) -> PlanningRequestItem | None:
    if raw_item is None or raw_item.get("projectId") != project_id:
        return None
    return load_planning_request(raw_item)


def read_request(
    store: PlanningStore,
    artifacts: ArtifactReader,
    project_id: str,
    request_id: str,
    now: datetime,
    correlation_id: str,
) -> AdmitResult:
    """``GET`` one Planning_Request (5.1, 5.7, 6.6, 10.3, 10.4).

    A request of another project is the shared 404. Only ``SUCCEEDED`` reads the artifact, and
    only after the SHA-256 matches ``resultChecksum``; any mismatch or parse failure is a 500
    with no content.
    """
    try:
        item = _load(store.get(f"PLANREQ#{request_id}", "META"), project_id)
        if item is None:
            return not_found_result(correlation_id)
        decision = effective_view(item, now)
        if decision.persist_failed and not _persist_stale_failure(store, item, decision, now):
            # A worker reached a terminal state first. Report what is stored now.
            item = _load(store.get(f"PLANREQ#{request_id}", "META"), project_id)
            if item is None:
                return not_found_result(correlation_id)
            decision = effective_view(item, now)
    except CorruptItem:
        return _internal_error(correlation_id)
    except StoreUnavailable:
        return error_result("SERVICE_UNAVAILABLE", correlation_id)
    proposal: PlanningProposal | None = None
    if decision.read_artifact:
        proposal = _read_proposal(artifacts, item)
        if proposal is None:
            return _internal_error(correlation_id)
    try:
        view = to_view(item, decision, proposal)
    except ValueError:
        return _internal_error(correlation_id)
    return AdmitResult(200, to_wire(view))
