"""Request validation and admission for ``POST …/evaluation-requests`` (tasks 3.1 and 10.2).

``validate_create_request`` is pure: the body size is checked before parsing (413), then the
Contract is the only validator. ``admit`` runs steps 4 to 12 of the design's admission order
against the store, artifact and Comparison_Service ports. Time and IDs come from ports.
"""

import contextlib
from collections.abc import Mapping
from datetime import datetime
from typing import Any, Final, NamedTuple

from simtj_evaluation_agent.access import AccessOutcome, decide_access
from simtj_evaluation_agent.api.comparison_client import (
    Insufficient,
    PassThrough,
    Unavailable,
)
from simtj_evaluation_agent.api.deps import ApiDeps, Caller
from simtj_evaluation_agent.api.evaluation_key import evaluation_key
from simtj_evaluation_agent.api.idempotency import (
    IdempotencyDecision,
    decide_idempotency,
    idempotency_key_valid,
    request_hash,
)
from simtj_evaluation_agent.api.responses import (
    ApiResponse,
    denied_response,
    error_response,
    issues_response,
)
from simtj_evaluation_agent.contracts import (
    MAX_REQUEST_BODY_BYTES,
    ContractIssues,
    ContractValidationError,
    CreateEvaluationRequest,
    field_issue,
    load_json,
    parse_contract,
    present,
    to_error_envelope,
    to_wire,
)
from simtj_evaluation_agent.items import (
    IDEMPOTENCY_TTL_SECONDS,
    comparison_pk,
    evaluation_key_pk,
    evaluation_key_sk,
    evaluation_request_item,
    idempotency_pk,
    idempotency_record_item,
    request_pk,
)
from simtj_evaluation_agent.ports import (
    ConditionFailed,
    ProjectCheck,
    Put,
    StoreUnavailable,
    TransactionCancelled,
)
from simtj_evaluation_agent.versions import PROMPT_VERSION, TOOL_SET_VERSION


class RequestRejection(NamedTuple):
    """A rejected request: the HTTP status and the Contract issues for the Error_Envelope."""

    status: int
    issues: ContractIssues


def validate_create_request(raw: bytes) -> CreateEvaluationRequest | RequestRejection:
    if len(raw) > MAX_REQUEST_BODY_BYTES:
        return RequestRejection(413, ContractIssues(code="PAYLOAD_TOO_LARGE", field_errors=()))
    try:
        document = load_json(raw)
    except ContractValidationError as error:
        return RequestRejection(400, error.issues)
    parsed = parse_contract("CreateEvaluationRequest", document)
    if not parsed.ok:
        return RequestRejection(400, parsed.issues)  # type: ignore[arg-type]
    return parsed.value  # type: ignore[return-value]


# ---------------------------------------------------------------------------------------
# Steps 4 to 12 of design "POST admission order" (task 10.2)
# ---------------------------------------------------------------------------------------
POST_ROUTE_KEY: Final = "POST /projects/{projectId}/ai/evaluation-requests"
_IDEMPOTENCY_HEADER_PATH: Final = "/headers/Idempotency-Key"


def _accepted(request_id: str, status: str, correlation_id: str) -> dict[str, Any]:
    return {"requestId": request_id, "status": status, "correlationId": correlation_id}


def _validated_accepted(body: dict[str, Any]) -> dict[str, Any]:
    if not parse_contract("EvaluationRequestAccepted", body).ok:  # a bug, never bad input
        raise ValueError("accepted body breaks the EvaluationRequestAccepted contract")
    return body


def _stored_response(record: Mapping[str, Any]) -> ApiResponse:
    return ApiResponse(int(record["statusCode"]), dict(record["responseBody"]))


def _idempotency_conflict(correlation_id: str) -> ApiResponse:
    return error_response("IDEMPOTENCY_CONFLICT", correlation_id)


def _unavailable(correlation_id: str) -> ApiResponse:
    return error_response("SERVICE_UNAVAILABLE", correlation_id)


def _pass_through(outcome: PassThrough, correlation_id: str) -> ApiResponse:
    """Same status, code and ``fieldErrors`` as the Comparison_Service (1.8)."""
    parsed = parse_contract("ErrorEnvelope", dict(outcome.envelope))
    if not parsed.ok:
        return _unavailable(correlation_id)
    wire = to_wire(parsed.value)
    wire["correlationId"] = correlation_id
    return ApiResponse(outcome.status, wire)


def _insufficient_runs(outcome: Insufficient) -> tuple[dict[str, Any], ...]:
    runs: list[dict[str, Any]] = []
    for run_id, status in outcome.runs:
        entry: dict[str, Any] = {"runId": run_id, "reason": "RUN_NOT_SUCCEEDED"}
        if status is not None:
            entry["status"] = status
        runs.append(entry)
    return tuple(runs)


def _failed_invoke_values(now_iso: str, correlation_id: str) -> dict[str, Any]:
    envelope = to_error_envelope(
        ContractIssues(code="SERVICE_UNAVAILABLE", field_errors=()), correlation_id
    )
    return {
        "status": "FAILED",
        "finishedAt": now_iso,
        "failure": to_wire(envelope),
        "failureCategory": "WORKER_INVOKE_FAILED",
    }


def admit(  # noqa: PLR0911 - one return per documented admission outcome
    raw_body: bytes, idempotency_key: object, caller: Caller, deps: ApiDeps
) -> ApiResponse:
    """Steps 4 to 12. Each step stops on failure; nothing is written before the transaction."""
    cid = caller.correlation_id
    # 4. Idempotency-Key header.
    if not idempotency_key_valid(idempotency_key):
        code = "REQUIRED" if idempotency_key in (None, "") else "OUT_OF_RANGE"
        return error_response(
            "VALIDATION_ERROR", cid, [field_issue(_IDEMPOTENCY_HEADER_PATH, code)]
        )
    key = str(idempotency_key)
    # 5. Body validation.
    request = validate_create_request(raw_body)
    if isinstance(request, RequestRejection):
        return issues_response(request.issues, cid)
    # 6. The pair form also needs comparison.create, before any Comparison_Service call (17.3).
    pair = present(request.comparison_id) is None
    if pair:
        outcome = decide_access(caller.role, "comparison.create", caller.is_member, True)
        if not outcome.allowed:
            return denied_response(outcome, cid)
    # 7. Idempotency.
    now = deps.clock.now()
    hash_of_request = request_hash(POST_ROUTE_KEY, {"projectId": caller.project_id}, raw_body)
    try:
        existing = deps.store.get_item(idempotency_pk(caller.sub), f"KEY#{key}")
    except StoreUnavailable:
        return _unavailable(cid)
    decision = decide_idempotency(existing, hash_of_request, now)
    if decision is IdempotencyDecision.REPLAY and existing is not None:
        return _stored_response(existing)
    if decision is IdempotencyDecision.CONFLICT:
        return _idempotency_conflict(cid)
    # 8. Resolve the comparison.
    insufficient: Insufficient | None = None
    try:
        if pair:
            baseline = present(request.baseline_run_id) or ""
            candidates = list(present(request.comparison_run_ids) or ())
            resolved = deps.comparisons.create(
                caller.project_id,
                baseline,
                candidates,
                access_token=caller.access_token,
                correlation_id=cid,
            )
            if isinstance(resolved, PassThrough):
                return _pass_through(resolved, cid)
            if isinstance(resolved, Unavailable):
                return _unavailable(cid)
            if isinstance(resolved, Insufficient):
                insufficient, comparison_id = resolved, None
            else:
                comparison_id = resolved.comparison_id
        else:
            comparison_id = present(request.comparison_id)
            pointer = deps.store.get_item(comparison_pk(comparison_id), "META")
            if pointer is None or pointer.get("projectId") != caller.project_id:
                return denied_response(AccessOutcome(False, 404, "NOT_FOUND"), cid)
    except StoreUnavailable:
        return _unavailable(cid)
    goal = present(request.goal)
    request_id = deps.ids.request_id()
    created_at = deps.clock.now_iso()
    # 9. Evaluation_Key reuse (7.1). Not reachable on the 6.4 path: no comparison exists.
    evaluation_key_value: str | None = None
    if comparison_id is not None:
        evaluation_key_value = evaluation_key(
            caller.project_id, comparison_id, goal, request.locale, PROMPT_VERSION, TOOL_SET_VERSION
        )
        try:
            holder = deps.store.get_item(
                evaluation_key_pk(comparison_id), evaluation_key_sk(evaluation_key_value)
            )
        except StoreUnavailable:
            return _unavailable(cid)
        if holder is not None:
            body = _validated_accepted(_accepted(holder["requestId"], "SUCCEEDED", cid))
            return _store_reuse(deps, caller, key, hash_of_request, body, created_at, now)
    # 10. One transaction: request, idempotency record, project not-deleting check.
    status = "INSUFFICIENT_DATA" if insufficient is not None else "QUEUED"
    item = evaluation_request_item(
        request_id=request_id,
        project_id=caller.project_id,
        comparison_id=comparison_id,
        goal=goal,
        locale=request.locale,
        status=status,
        created_at=created_at,
        created_by=caller.sub,
        correlation_id=cid,
        evaluation_key=evaluation_key_value,
        insufficient_runs=_insufficient_runs(insufficient) if insufficient else None,
    )
    body = _validated_accepted(_accepted(request_id, status, cid))
    record = idempotency_record_item(
        sub=caller.sub,
        key=key,
        request_hash=hash_of_request,
        status_code=202,
        response_body=body,
        created_at=created_at,
        expires_at=int(now.timestamp()) + IDEMPOTENCY_TTL_SECONDS,
    )
    try:
        deps.store.transact_write(
            [
                Put(item),
                Put(record, replace_expired_at=int(now.timestamp())),
                ProjectCheck(caller.project_id),
            ]
        )
    except TransactionCancelled as cancelled:
        return _after_cancellation(cancelled, deps, caller, key, hash_of_request, now)
    except StoreUnavailable:
        return _unavailable(cid)
    if insufficient is not None:
        return ApiResponse(202, body)
    # 11. Invoke the worker asynchronously. A failure fails the request; the client sees it on poll.
    try:
        deps.worker.invoke_async(
            {
                "requestId": request_id,
                "projectId": caller.project_id,
                "accessToken": caller.access_token,
            }
        )
    except Exception:  # noqa: BLE001 - any invoke failure ends the request, never the response
        with contextlib.suppress(ConditionFailed, StoreUnavailable):
            deps.store.update_item(
                request_pk(request_id),
                "META",
                _failed_invoke_values(deps.clock.now_iso(), cid),
                expect_status=("QUEUED",),
            )
    # 12.
    return ApiResponse(202, body)


def _store_reuse(
    deps: ApiDeps,
    caller: Caller,
    key: str,
    hash_of_request: str,
    body: dict[str, Any],
    created_at: str,
    now: datetime,
) -> ApiResponse:
    """200 for a claimed Evaluation_Key: store the body, invoke nothing (7.1)."""
    record = idempotency_record_item(
        sub=caller.sub,
        key=key,
        request_hash=hash_of_request,
        status_code=200,
        response_body=body,
        created_at=created_at,
        expires_at=int(now.timestamp()) + IDEMPOTENCY_TTL_SECONDS,
    )
    try:
        deps.store.transact_write(
            [Put(record, replace_expired_at=int(now.timestamp())), ProjectCheck(caller.project_id)]
        )
    except TransactionCancelled as cancelled:
        return _after_cancellation(cancelled, deps, caller, key, hash_of_request, now, offset=0)
    except StoreUnavailable:
        return _unavailable(caller.correlation_id)
    return ApiResponse(200, body)


def _after_cancellation(
    cancelled: TransactionCancelled,
    deps: ApiDeps,
    caller: Caller,
    key: str,
    hash_of_request: str,
    now: datetime,
    *,
    offset: int = 1,
) -> ApiResponse:
    """An idempotency entry re-reads (REPLAY or CONFLICT); the project check is the shared 404."""
    cid = caller.correlation_id
    reasons = cancelled.reasons
    check_index = len(reasons) - 1
    if reasons[check_index] is not None:
        return denied_response(AccessOutcome(False, 404, "NOT_FOUND"), cid)
    if offset < len(reasons) and reasons[offset] is not None:
        try:
            existing = deps.store.get_item(idempotency_pk(caller.sub), f"KEY#{key}")
        except StoreUnavailable:
            return _unavailable(cid)
        decision = decide_idempotency(existing, hash_of_request, now)
        if decision is IdempotencyDecision.REPLAY and existing is not None:
            return _stored_response(existing)
        if decision is IdempotencyDecision.CONFLICT:
            return _idempotency_conflict(cid)
    return _unavailable(cid)
