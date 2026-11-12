"""Planning_API Lambda handler (design "Planning_API", steps 1 and 2 of the admission order).

Routes:

- ``POST /projects/{projectId}/ai/planning-requests``
- ``GET  /projects/{projectId}/ai/planning-requests/{requestId}``

The caller's role comes only from the verified authorizer claims (1.12, 15.5): headers, query
strings and body fields never name a role. Access is decided before any write (1.4, 1.11,
15.2). No route or code path writes ``SCENARIO#`` items or ``interventions.json`` (5.2).
One API log line per request (7.1, 7.3). The access token is held in memory only, passed to the
worker event, and never logged or stored.
"""

import base64
import os
import re
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final

from simtj_contracts import ContractIssues, CreatePlanningRequest
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import FieldIssue

from simtj_planning_agent.access import (
    PLANNING_PERMISSION,
    caller_role,
    decide_access,
)
from simtj_planning_agent.api.admission import (
    AdmitResult,
    ScenarioAreaMismatch,
    SourceNotFound,
    admit,
    error_result,
    not_found_result,
    resolve_source,
    scenario_mismatch_result,
    validate_create_request,
)
from simtj_planning_agent.api.idempotency import idempotency_key_valid, request_hash
from simtj_planning_agent.api.view import read_request
from simtj_planning_agent.contract_refs import ID_PATTERNS, ROLES
from simtj_planning_agent.logging import log_event
from simtj_planning_agent.ports import (
    ArtifactReader,
    Clock,
    IdSource,
    LimitsReader,
    PlanningStore,
    StoreUnavailable,
    WorkerInvoker,
)

ADMIN_ROLE: Final = ROLES[0]  # "simtj-admin"
POST_ROUTE: Final = "POST /projects/{projectId}/ai/planning-requests"
GET_ROUTE: Final = "GET /projects/{projectId}/ai/planning-requests/{requestId}"
IDEMPOTENCY_HEADER: Final = "idempotency-key"
IDEMPOTENCY_KEY_POINTER: Final = "/headers/idempotency-key"
CORRELATION_HEADER: Final = "x-correlation-id"
_UUID: Final = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
_IDEMPOTENCY_CHARS: Final = re.compile(r"[A-Za-z0-9_-]+")
_PROJECT_ID: Final = re.compile(ID_PATTERNS["prj"])
_REQUEST_ID: Final = re.compile(ID_PATTERNS["req"])


@dataclass(frozen=True)
class ApiDeps:
    store: PlanningStore
    artifacts: ArtifactReader
    limits: LimitsReader
    worker: WorkerInvoker
    clock: Clock
    ids: IdSource


def _headers(event: Mapping[str, Any]) -> dict[str, str]:
    raw = event.get("headers") or {}
    return {str(k).lower(): str(v) for k, v in raw.items() if isinstance(v, str)}


def _claims(event: Mapping[str, Any]) -> Mapping[str, Any]:
    context = event.get("requestContext") or {}
    authorizer = context.get("authorizer") or {}
    jwt = authorizer.get("jwt") or {}
    claims = jwt.get("claims") or {}
    return claims if isinstance(claims, Mapping) else {}


def correlation_id_for(headers: Mapping[str, str], ids: IdSource) -> str:
    """A valid incoming ``x-correlation-id`` (lowercase UUID), else a new one (7.3)."""
    incoming = headers.get(CORRELATION_HEADER, "")
    return incoming if _UUID.fullmatch(incoming) else ids.correlation_id()


def _bearer(headers: Mapping[str, str]) -> str:
    value = headers.get("authorization", "")
    return value[7:].strip() if value[:7].lower() == "bearer " else ""


def _raw_body(event: Mapping[str, Any]) -> bytes:
    body = event.get("body")
    if body is None:
        return b""
    if event.get("isBase64Encoded"):
        try:
            return base64.b64decode(str(body), validate=True)
        except ValueError:
            return b"\xff"  # not UTF-8, so it fails JSON validation (400)
    return str(body).encode("utf-8")


def _response(result: AdmitResult, correlation_id: str) -> dict[str, Any]:
    return {
        "statusCode": result.status,
        "headers": {
            "content-type": "application/json",
            CORRELATION_HEADER: correlation_id,
            "cache-control": "no-store",
        },
        "body": canonical_json(result.body),
    }


def _validation_result(issues: ContractIssues, correlation_id: str) -> AdmitResult:
    return error_result(issues.code, correlation_id, issues.field_errors)


def _access(
    deps: ApiDeps, event: Mapping[str, Any], project_id: str, correlation_id: str
) -> tuple[AdmitResult | None, str | None, str]:
    """Steps 2: role from claims, project and membership reads, ``decide_access``.

    Returns ``(denial, role, sub)``. A denial writes nothing, counts nothing, invokes nothing.
    """
    claims = _claims(event)
    role = caller_role(claims)
    sub = claims.get("sub") if isinstance(claims.get("sub"), str) else ""
    if role is None or not sub:
        return error_result("FORBIDDEN", correlation_id), role, str(sub)
    if not _PROJECT_ID.fullmatch(project_id):
        return not_found_result(correlation_id), role, str(sub)
    project = deps.store.get(f"PROJECT#{project_id}", "META")
    exists = project is not None and project.get("deleting") is not True
    # Membership is read for every non-Admin caller (1.12); an Admin sees every project.
    member = role == ADMIN_ROLE or (
        deps.store.get(f"PROJECT#{project_id}", f"MEMBER#{sub}") is not None
    )
    outcome = decide_access(role, PLANNING_PERMISSION, member, exists)
    if not outcome.allowed:
        assert outcome.code is not None
        return error_result(outcome.code, correlation_id), role, str(sub)
    return None, role, str(sub)


def _post(
    deps: ApiDeps,
    event: Mapping[str, Any],
    project_id: str,
    sub: str,
    role: str,
    correlation_id: str,
    headers: Mapping[str, str],
) -> tuple[AdmitResult, str | None]:
    key = headers.get(IDEMPOTENCY_HEADER)
    if key is None or not idempotency_key_valid(key) or _IDEMPOTENCY_CHARS.fullmatch(key) is None:
        code = "REQUIRED" if key is None else "INVALID_FORMAT"
        issue = FieldIssue(IDEMPOTENCY_KEY_POINTER, code, "A valid Idempotency-Key is required.")
        return error_result("VALIDATION_ERROR", correlation_id, (issue,)), None
    raw = _raw_body(event)
    parsed = validate_create_request(raw)
    if isinstance(parsed, ContractIssues):
        return _validation_result(parsed, correlation_id), None
    assert isinstance(parsed, CreatePlanningRequest)
    source = resolve_source(deps.store, project_id, parsed)
    if isinstance(source, SourceNotFound):
        return not_found_result(correlation_id), None
    if isinstance(source, ScenarioAreaMismatch):
        return scenario_mismatch_result(correlation_id), None
    request_id = deps.ids.request_id()
    result = admit(
        store=deps.store,
        limits=deps.limits,
        worker=deps.worker,
        project_id=project_id,
        caller_sub=sub,
        caller_role=role,
        idempotency_key=key,
        request_hash=request_hash(POST_ROUTE, {"projectId": project_id}, raw),
        body=parsed,
        source=source,
        access_token=_bearer(headers),
        request_id=request_id,
        correlation_id=correlation_id,
        now=deps.clock.now(),
    )
    replayed = result.body.get("requestId") if result.status == 202 else None
    return result, replayed if isinstance(replayed, str) else None


def handle(event: Mapping[str, Any], deps: ApiDeps) -> dict[str, Any]:
    """Route one API Gateway HTTP API (payload v2) event."""
    started = deps.clock.now()
    headers = _headers(event)
    correlation_id = correlation_id_for(headers, deps.ids)
    route_key = str(event.get("routeKey", ""))
    params = event.get("pathParameters") or {}
    project_id = str(params.get("projectId", ""))
    role: str | None = None
    request_id: str | None = None
    try:
        if route_key not in (POST_ROUTE, GET_ROUTE):
            result = not_found_result(correlation_id)
        else:
            denial, role, sub = _access(deps, event, project_id, correlation_id)
            if denial is not None:
                result = denial
            elif route_key == POST_ROUTE:
                result, request_id = _post(
                    deps, event, project_id, sub, str(role), correlation_id, headers
                )
            else:
                request_id = str(params.get("requestId", ""))
                if not _REQUEST_ID.fullmatch(request_id):
                    result = not_found_result(correlation_id)
                else:
                    result = read_request(
                        deps.store,
                        deps.artifacts,
                        project_id,
                        request_id,
                        deps.clock.now(),
                        correlation_id,
                    )
    except StoreUnavailable:
        result = error_result("SERVICE_UNAVAILABLE", correlation_id)
    _log(route_key, result.status, started, deps, request_id, correlation_id, project_id, role)
    return _response(result, correlation_id)


def _log(
    route_key: str,
    status: int,
    started: datetime,
    deps: ApiDeps,
    request_id: str | None,
    correlation_id: str,
    project_id: str,
    role: str | None,
) -> None:
    fields: dict[str, Any] = {
        "routeKey": route_key if route_key in (POST_ROUTE, GET_ROUTE) else "GET /unknown",
        "httpStatus": status,
        "durationMs": max(0, int((deps.clock.now() - started).total_seconds() * 1000)),
        "correlationId": correlation_id,
    }
    if request_id is not None and _REQUEST_ID.fullmatch(request_id):
        fields["requestId"] = request_id
    if _PROJECT_ID.fullmatch(project_id):
        fields["projectId"] = project_id
    if role is not None:
        fields["callerRole"] = role
    log_event("planning.api.request", **fields)


# --------------------------------------------------------------------------- Lambda wiring


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)


class UlidIds:
    """Production IDs: ``req-``/``prop-`` + lowercase ULID (contract patterns), UUID4."""

    def request_id(self) -> str:
        from ulid import ULID

        return f"req-{str(ULID()).lower()}"

    def proposal_id(self) -> str:
        from ulid import ULID

        return f"prop-{str(ULID()).lower()}"

    def correlation_id(self) -> str:
        return str(uuid.uuid4())


_DEPS: dict[str, ApiDeps] = {}


def _build_deps() -> ApiDeps:
    """Environment names: ``PROJECTS_TABLE``, ``ARTIFACT_BUCKET``, ``LIMITS_PARAMETER_PREFIX``,
    ``PLANNING_WORKER_FUNCTION`` (IR-015 amendment). The region comes from the Lambda
    environment; no region literal exists in this package."""
    import boto3

    from simtj_planning_agent.api.store import (
        BotoPlanningStore,
        LambdaWorkerInvoker,
        S3ArtifactStore,
        SsmLimitsReader,
    )
    from simtj_planning_agent.logging import configure_stdout_logger, configure_third_party_loggers

    configure_stdout_logger()
    configure_third_party_loggers()
    return ApiDeps(
        store=BotoPlanningStore(boto3.client("dynamodb"), os.environ["PROJECTS_TABLE"]),
        artifacts=S3ArtifactStore(boto3.client("s3"), os.environ["ARTIFACT_BUCKET"]),
        limits=SsmLimitsReader(boto3.client("ssm"), os.environ["LIMITS_PARAMETER_PREFIX"]),
        worker=LambdaWorkerInvoker(boto3.client("lambda"), os.environ["PLANNING_WORKER_FUNCTION"]),
        clock=SystemClock(),
        ids=UlidIds(),
    )


def lambda_handler(event: dict[str, Any], _context: object) -> dict[str, Any]:  # pragma: no cover
    """``live`` path: only runs inside a deployed Lambda. Never invoked by the test suite."""
    if "deps" not in _DEPS:
        _DEPS["deps"] = _build_deps()
    return handle(event, _DEPS["deps"])


__all__ = ["ApiDeps", "GET_ROUTE", "POST_ROUTE", "handle", "lambda_handler"]
