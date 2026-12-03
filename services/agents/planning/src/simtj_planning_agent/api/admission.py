"""Planning_API admission, validation part (design "Planning_API", POST step 4).

The admission transaction (steps 5 to 9) is added in task 8.4. This module is pure.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from simtj_contracts import (
    ERROR_CODE_TABLE,
    ContractIssues,
    CreatePlanningRequest,
    load_json,
    parse_contract,
    to_error_envelope,
    to_wire,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import ContractValidationError, FieldIssue

from simtj_planning_agent.api.idempotency import (
    IDEMPOTENCY_TTL_SECONDS,
    IdemDecision,
    IdemRecord,
    decide_idempotency,
)
from simtj_planning_agent.api.rate_limit import admission_outcome
from simtj_planning_agent.api.store import (
    idempotency_record_item,
    iso,
    planning_request_item,
    project_not_deleting_check,
    put_new,
    rate_counter_update,
    request_key,
)
from simtj_planning_agent.contract_refs import MAX_REQUEST_BODY_BYTES
from simtj_planning_agent.ports import (
    Cond,
    ConditionFailed,
    LimitsReader,
    LimitsUnavailable,
    PlanningStore,
    Put,
    StoreUnavailable,
    TransactionCancelled,
    Update,
    WorkerInvokeFailed,
    WorkerInvoker,
)
from simtj_planning_agent.worker.policy import failure_envelope

# A worker that cannot be invoked ends the request as a service failure. The failure
# categories of the contract have no dedicated entry (see REQUESTS.md); the nearest is a
# request that could not be processed in time.
INVOKE_FAILURE_CATEGORY = "REQUEST_TIMEOUT"


def validate_create_request(raw_body: bytes | str) -> CreatePlanningRequest | ContractIssues:
    """Validate a ``POST`` body against ``CreatePlanningRequest`` (1.1, 1.2, 1.3, 14.1).

    The size is checked before parsing (413 ``PAYLOAD_TOO_LARGE``). A body that is not JSON,
    an unknown field, a bad ``goal``, ``note`` or ``locale`` and a missing ``scenarioId``
    give ``VALIDATION_ERROR`` with RFC 6901 paths in ``fieldErrors``. The caller turns the
    issues into an envelope with ``to_error_envelope``.
    """
    size = len(raw_body) if isinstance(raw_body, bytes) else len(raw_body.encode("utf-8"))
    if size > MAX_REQUEST_BODY_BYTES:
        return ContractIssues(code="PAYLOAD_TOO_LARGE", field_errors=())
    try:
        document = load_json(raw_body)
    except ContractValidationError as error:
        return error.issues
    result = parse_contract("CreatePlanningRequest", document)
    if result.ok:
        assert isinstance(result.value, CreatePlanningRequest)
        return result.value
    assert result.issues is not None
    return result.issues


# --------------------------------------------------------------------------- steps 5 to 9
# The functions below are the rest of design "POST admission order". They are pure in the
# module-checklist sense: every effect goes through a port, and the instant is a parameter.


@dataclass(frozen=True, slots=True)
class ResolvedSource:
    """What the stored scenario version fixes for the request (1.5, 1.10)."""

    base_network_revision_id: str
    demand_revision_id: str


@dataclass(frozen=True, slots=True)
class SourceNotFound:
    """A missing area, scenario or version: the shared 404 (1.4)."""


@dataclass(frozen=True, slots=True)
class ScenarioAreaMismatch:
    """The scenario belongs to another area: 400 at ``/scenarioId`` (1.5, A-18)."""


type SourceResult = ResolvedSource | SourceNotFound | ScenarioAreaMismatch


def resolve_source(
    store: PlanningStore, project_id: str, body: CreatePlanningRequest
) -> SourceResult:
    """Look up the area, the scenario and the version named by the request.

    The version is read at ``SCENARIO#<scenarioId>`` / ``VERSION#<sourceScenarioVersionId>``, so
    a version ID that exists only in another scenario is simply absent here (1.4).
    """
    if store.get(f"PROJECT#{project_id}", f"AREA#{body.area_id}") is None:
        return SourceNotFound()
    scenario = store.get(f"PROJECT#{project_id}", f"SCENARIO#{body.scenario_id}")
    if scenario is None:
        return SourceNotFound()
    if scenario.get("areaId") != body.area_id:
        return ScenarioAreaMismatch()
    version = store.get(
        f"SCENARIO#{body.scenario_id}", f"VERSION#{body.source_scenario_version_id}"
    )
    if version is None:
        return SourceNotFound()
    network = version.get("networkRevisionId")
    demand = version.get("demandRevisionId")
    if not isinstance(network, str) or not isinstance(demand, str):
        return SourceNotFound()
    return ResolvedSource(network, demand)


@dataclass(frozen=True, slots=True)
class AdmitResult:
    """An HTTP answer: status and a wire body (accepted body or ``ErrorEnvelope``)."""

    status: int
    body: dict[str, Any]
    admitted: bool = False  # true only for a fresh admission


def error_result(
    code: str, correlation_id: str, field_errors: tuple[FieldIssue, ...] = ()
) -> AdmitResult:
    """An ``ErrorEnvelope`` answer; status and ``retryable`` come from ``ERROR_CODE_TABLE``."""
    envelope = to_error_envelope(ContractIssues(code, field_errors), correlation_id)
    return AdmitResult(int(ERROR_CODE_TABLE[code]["http"]), to_wire(envelope))


def not_found_result(correlation_id: str) -> AdmitResult:
    return error_result("NOT_FOUND", correlation_id)


def scenario_mismatch_result(correlation_id: str) -> AdmitResult:
    issue = FieldIssue("/scenarioId", "UNKNOWN_REFERENCE", "The scenario is not in this area.")
    return error_result("VALIDATION_ERROR", correlation_id, (issue,))


def _read_idempotency(store: PlanningStore, sub: str, key: str) -> IdemRecord | None:
    item = store.get(f"IDEMP#{sub}", f"KEY#{key}")
    if item is None:
        return None
    return IdemRecord(
        request_hash=str(item["requestHash"]),
        status=int(item["status"]),
        body=str(item["body"]),
        expires_at=int(item["expiresAt"]),
    )


def _replay(decision: IdemDecision, correlation_id: str) -> AdmitResult:
    if decision.kind == "CONFLICT":
        return error_result("IDEMPOTENCY_CONFLICT", correlation_id)
    assert decision.status is not None and decision.body is not None
    return AdmitResult(decision.status, load_json(decision.body))


def admit(
    *,
    store: PlanningStore,
    limits: LimitsReader,
    worker: WorkerInvoker,
    project_id: str,
    caller_sub: str,
    caller_role: str,
    idempotency_key: str,
    request_hash: str,
    body: CreatePlanningRequest,
    source: ResolvedSource,
    access_token: str,
    request_id: str,
    correlation_id: str,
    now: datetime,
) -> AdmitResult:
    """Steps 3 to 10 of the admission order. Nothing is written before the transaction."""
    now_epoch = int(now.timestamp())
    # Idempotency decision (1.7, 1.8, 9.3): a replay changes nothing and counts nothing.
    decision = decide_idempotency(
        _read_idempotency(store, caller_sub, idempotency_key), request_hash, now_epoch
    )
    if decision.kind != "PROCEED":
        return _replay(decision, correlation_id)
    # Limits read: a failure writes nothing (9.4).
    try:
        max_per_day = limits.max_ai_requests_per_user_per_day()
    except LimitsUnavailable:
        return error_result("SERVICE_UNAVAILABLE", correlation_id)
    accepted = {"requestId": request_id, "status": "QUEUED", "correlationId": correlation_id}
    entries = [
        rate_counter_update(caller_sub, now, max_per_day),
        put_new(
            planning_request_item(
                request_id=request_id,
                project_id=project_id,
                area_id=body.area_id,
                scenario_id=body.scenario_id,
                source_scenario_version_id=body.source_scenario_version_id,
                base_network_revision_id=source.base_network_revision_id,
                demand_revision_id=source.demand_revision_id,
                goal=body.goal,
                locale=body.locale,
                created_at=now,
                created_by=caller_sub,
                correlation_id=correlation_id,
                caller_role=caller_role,
            )
        ),
        Put(
            idempotency_record_item(
                sub=caller_sub,
                key=idempotency_key,
                request_hash=request_hash,
                status=202,
                body=canonical_json(accepted),
                expires_at=now_epoch + IDEMPOTENCY_TTL_SECONDS,
            ),
            Cond("not_exists_or_expired", value=now_epoch),
        ),
        project_not_deleting_check(project_id),
    ]
    try:
        store.transact(entries)
    except TransactionCancelled as cancelled:
        outcome = admission_outcome(cancelled.reasons)
        if outcome == "RATE_LIMITED":
            return error_result("RATE_LIMITED", correlation_id)
        if outcome == "PROJECT_DELETING":
            return not_found_result(correlation_id)
        if outcome == "IDEMPOTENCY_RECHECK":
            again = decide_idempotency(
                _read_idempotency(store, caller_sub, idempotency_key), request_hash, now_epoch
            )
            if again.kind != "PROCEED":
                return _replay(again, correlation_id)
        return error_result("SERVICE_UNAVAILABLE", correlation_id)
    except StoreUnavailable:
        return error_result("SERVICE_UNAVAILABLE", correlation_id)
    # Hand off. The note travels only in this event; it is not stored (A-07).
    event: dict[str, Any] = {
        "requestId": request_id,
        "projectId": project_id,
        "accessToken": access_token,
    }
    if isinstance(body.note, str) and body.note != "":  # absent is the MISSING sentinel
        event["note"] = body.note
    if isinstance(body.source_request_id, str):  # absent is the MISSING sentinel
        event["sourceRequestId"] = body.source_request_id
    try:
        worker.invoke_async(event)
    except WorkerInvokeFailed:
        _fail_queued(store, request_id, body.locale, correlation_id, now)
    return AdmitResult(202, accepted, admitted=True)


def _fail_queued(
    store: PlanningStore, request_id: str, locale: str, correlation_id: str, now: datetime
) -> None:
    """``QUEUED -> FAILED`` / ``SERVICE_UNAVAILABLE`` after an invoke failure (PA-11)."""
    failure = failure_envelope(INVOKE_FAILURE_CATEGORY, locale, correlation_id)
    try:
        store.update(
            Update(
                key=request_key(request_id),
                set={
                    "status": "FAILED",
                    "finishedAt": iso(now),
                    "failure": to_wire(failure),
                    "failureCategory": INVOKE_FAILURE_CATEGORY,
                },
                condition=Cond("attr_eq", "status", "QUEUED"),
            )
        )
    except (ConditionFailed, StoreUnavailable):
        pass  # the GET path still derives FAILED after 300 s (PA-11)
