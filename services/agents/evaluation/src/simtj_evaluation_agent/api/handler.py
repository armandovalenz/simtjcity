"""The Evaluation_API Lambda (task 10.5): routing, access and the shared admission steps 1 to 3.

Three routes under ``/projects/{projectId}/ai/evaluation-requests``. The role comes only from
the validated token claim (1.6). Every route reads the Project and the membership, runs
``decide_access`` and only then does anything else. Exceptions are caught at the boundary and
returned as 500 ``INTERNAL_ERROR`` with no exception text (9.7).
"""

import base64
import os
import re
from collections.abc import Mapping
from typing import Any, Final

from simtj_evaluation_agent.access import caller_role, decide_access
from simtj_evaluation_agent.api.admission import admit
from simtj_evaluation_agent.api.deps import ApiDeps, Caller
from simtj_evaluation_agent.api.report_list import list_reports
from simtj_evaluation_agent.api.responses import (
    ApiResponse,
    denied_response,
    error_response,
)
from simtj_evaluation_agent.api.view import read_request
from simtj_evaluation_agent.contracts import ID_PATTERNS, MAX_REQUEST_BODY_BYTES, canonical_json
from simtj_evaluation_agent.keys import project_pk
from simtj_evaluation_agent.logging import log_event
from simtj_evaluation_agent.ports import StoreUnavailable

__all__ = ["ApiDeps", "handle", "lambda_handler"]

POST_ROUTE: Final = "POST /projects/{projectId}/ai/evaluation-requests"
LIST_ROUTE: Final = "GET /projects/{projectId}/ai/evaluation-requests"
GET_ROUTE: Final = "GET /projects/{projectId}/ai/evaluation-requests/{requestId}"
_PERMISSION: Final = {POST_ROUTE: "evaluation.request", LIST_ROUTE: "evaluation.view"}
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_PROJECT_ID = re.compile(ID_PATTERNS["prj"])
_REQUEST_ID = re.compile(ID_PATTERNS["req"])
_ADMIN: Final = "simtj-admin"


def _headers(event: Mapping[str, Any]) -> dict[str, str]:
    raw = event.get("headers") or {}
    return {str(k).lower(): str(v) for k, v in raw.items() if isinstance(v, str)}


def _correlation_id(headers: Mapping[str, str], deps: ApiDeps) -> str:
    candidate = headers.get("x-correlation-id", "")
    return candidate if _UUID.fullmatch(candidate) else deps.ids.correlation_id()


def _claims(event: Mapping[str, Any]) -> Mapping[str, Any]:
    try:
        return event["requestContext"]["authorizer"]["jwt"]["claims"] or {}
    except (KeyError, TypeError):
        return {}


def _body_bytes(event: Mapping[str, Any]) -> bytes:
    body = event.get("body") or ""
    if event.get("isBase64Encoded"):
        return base64.b64decode(body)
    return body.encode("utf-8") if isinstance(body, str) else bytes(body)


def _bearer(headers: Mapping[str, str]) -> str:
    value = headers.get("authorization", "")
    return value[7:] if value[:7].lower() == "bearer " else ""


def _response(result: ApiResponse, correlation_id: str) -> dict[str, Any]:
    return {
        "statusCode": result.status,
        "headers": {"content-type": "application/json", "x-correlation-id": correlation_id},
        "body": canonical_json(dict(result.body)),
    }


def _route(event: Mapping[str, Any]) -> str:
    return str(event.get("routeKey", ""))


def _dispatch(
    event: Mapping[str, Any], deps: ApiDeps, headers: Mapping[str, str], correlation_id: str
) -> tuple[ApiResponse, dict[str, Any]]:
    """Returns the response and the loggable context (project, role, request IDs)."""
    route = _route(event)
    context: dict[str, Any] = {}
    if route not in (POST_ROUTE, LIST_ROUTE, GET_ROUTE):
        return error_response("NOT_FOUND", correlation_id), context
    params = event.get("pathParameters") or {}
    project_id = str(params.get("projectId", ""))
    if _PROJECT_ID.fullmatch(project_id) is None:
        return error_response("NOT_FOUND", correlation_id), context
    context["projectId"] = project_id
    # 2. Oversized POST bodies are refused before any parsing (1.4).
    body = b""
    if route == POST_ROUTE:
        body = _body_bytes(event)
        if len(body) > MAX_REQUEST_BODY_BYTES:
            return error_response("PAYLOAD_TOO_LARGE", correlation_id), context
    # 3. Role from claims only, then visibility, then the access decision (17.1).
    claims = _claims(event)
    role = caller_role(claims)
    context["callerRole"] = role
    sub = claims.get("sub")
    token = _bearer(headers)
    if not isinstance(sub, str) or not sub or not token:
        return error_response("UNAUTHENTICATED", correlation_id), context
    project = deps.store.get_item(project_pk(project_id), "META")
    project_exists = project is not None and project.get("deleting") is not True
    is_member = role == _ADMIN
    if project_exists and role is not None and role != _ADMIN:
        is_member = deps.store.get_item(project_pk(project_id), f"MEMBER#{sub}") is not None
    permission = _PERMISSION.get(route, "evaluation.view")
    outcome = decide_access(role, permission, is_member, project_exists)  # type: ignore[arg-type]
    if not outcome.allowed:
        return denied_response(outcome, correlation_id), context
    if route == POST_ROUTE:
        caller = Caller(
            sub=sub,
            role=role,
            access_token=token,
            correlation_id=correlation_id,
            project_id=project_id,
            is_member=is_member,
            project_exists=True,
        )
        result = admit(body, headers.get("idempotency-key"), caller, deps)
        request_id = result.body.get("requestId") if result.status < 300 else None
        if isinstance(request_id, str):
            context["requestId"] = request_id
        return result, context
    if route == LIST_ROUTE:
        query = event.get("queryStringParameters") or {}
        return list_reports(deps.store, project_id, query, correlation_id), context
    request_id = str(params.get("requestId", ""))
    if _REQUEST_ID.fullmatch(request_id) is None:
        return error_response("NOT_FOUND", correlation_id), context
    context["requestId"] = request_id
    result = read_request(
        deps.store, deps.artifacts, project_id, request_id, deps.clock.now(), correlation_id
    )
    return result, context


def handle(event: Mapping[str, Any], deps: ApiDeps) -> dict[str, Any]:
    started = deps.clock.now()
    headers = _headers(event)
    correlation_id = _correlation_id(headers, deps)
    context: dict[str, Any] = {}
    try:
        result, context = _dispatch(event, deps, headers, correlation_id)
    except StoreUnavailable:
        result = error_response("SERVICE_UNAVAILABLE", correlation_id)
    except Exception:  # noqa: BLE001 - the boundary: no exception text reaches a client (9.7)
        result = error_response("INTERNAL_ERROR", correlation_id)
    elapsed_ms = int((deps.clock.now() - started).total_seconds() * 1000)
    route = _route(event)
    log_event(
        "evaluation.api.request",
        routeKey=route if route in (POST_ROUTE, LIST_ROUTE, GET_ROUTE) else "GET /unknown",
        httpStatus=result.status,
        durationMs=elapsed_ms,
        correlationId=correlation_id,
        **{k: v for k, v in context.items() if v is not None},
    )
    return _response(result, correlation_id)


_DEPS: ApiDeps | None = None


def _build_deps() -> ApiDeps:
    """Wire the boto3 adapters from environment variables; the region is never a literal."""
    import boto3
    import httpx

    from simtj_evaluation_agent.api.comparison_client import (
        COMPARISON_TIMEOUT_SECONDS,
        HttpComparisonClient,
    )
    from simtj_evaluation_agent.api.store import (
        BotoEvaluationStore,
        LambdaWorkerInvoker,
        S3ArtifactReader,
    )
    from simtj_evaluation_agent.evidence import load_api_base_url
    from simtj_evaluation_agent.runtime import SystemClock, UlidIdSource

    base_url = load_api_base_url(boto3.client("ssm"), os.environ["API_BASE_URL_PARAMETER"])
    return ApiDeps(
        store=BotoEvaluationStore(boto3.client("dynamodb"), os.environ["PROJECTS_TABLE"]),
        artifacts=S3ArtifactReader(boto3.client("s3"), os.environ["ARTIFACT_BUCKET"]),
        comparisons=HttpComparisonClient(
            base_url, httpx.Client(timeout=COMPARISON_TIMEOUT_SECONDS)
        ),
        worker=LambdaWorkerInvoker(
            boto3.client("lambda"), os.environ["EVALUATION_WORKER_FUNCTION"]
        ),
        clock=SystemClock(),
        ids=UlidIdSource(),
    )


def lambda_handler(event: Mapping[str, Any], _context: object = None) -> dict[str, Any]:
    global _DEPS  # noqa: PLW0603 - one container-scoped dependency set
    if _DEPS is None:
        _DEPS = _build_deps()
    return handle(event, _DEPS)
