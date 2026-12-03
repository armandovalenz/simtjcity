"""AgentCore entrypoint of the AI Helper (same runtime as the planning product agent).

AgentCore Runtime has one ``@app.entrypoint`` per application, so the Helper rides on the
existing planning runtime. A payload whose ``operation`` starts with ``helper.`` goes here; any
other payload is a planning ``AgentInvocationPayload`` and is untouched. The API
(``services/api/src/adapters/aws/helper-agent.ts``) sends exactly this closed envelope:

    {"operation": "helper.chat" | "helper.memory.list" | "helper.memory.clear"
                  | "helper.memory.write",
     "requestId": "...", "correlationId": "<uuid>", "projectId": "prj-...",
     "caller": {"sub": "<JWT sub>"}, "request": {...}}

``request`` is a ``HelperChatRequest``, ``HelperMemoryListRequest`` or
``HelperMemoryClearRequest`` and is validated strictly (unknown fields are rejected). For
``helper.memory.write`` it is the closed pair ``{"kind": "DELEGATION_RECOMMENDATION", "text"}``
(spin-agent-delegation 4a.2): a pointer and a summary the Helper_API wrote from a stored result,
saved as one memory event of the caller in the project. It has no ``projectId`` of its own. The
bearer token arrives only in the allowlisted access-token header, never in the payload. The
payload ``caller.sub`` is a claim to verify, not an identity: it must equal the ``sub`` of the
token, else the call is rejected (403). ``projectId`` must equal ``request.projectId``. The
reply echoes ``correlationId`` from the payload.
"""

import hmac
import os
import re
import uuid
from collections.abc import Callable, Mapping
from typing import Any, Final

from simtj_planning_agent.helper.chat import (
    UNKNOWN_OPERATION,
    HelperDeps,
    HelperResult,
    IdempotencyCache,
    error_result,
    log_outcome,
    run_helper_chat,
    run_memory_clear,
    run_memory_list,
    run_memory_write,
    unexpected_result,
)
from simtj_planning_agent.helper.config import HelperConfig
from simtj_planning_agent.helper.identity import InvalidIdentity, caller_subject
from simtj_planning_agent.tools.simtj_client import MissingAccessToken, access_token_from_context

OPERATION_PREFIX: Final = "helper."
OPERATIONS: Final = (
    "helper.chat",
    "helper.memory.list",
    "helper.memory.clear",
    "helper.memory.write",
)
ENVELOPE_KEYS: Final = frozenset(
    {"operation", "requestId", "correlationId", "projectId", "caller", "request"}
)
CORRELATION_HEADER: Final = "X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Correlation-Id"
_UUID: Final = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
_PROJECT_ID: Final = re.compile(r"prj-[a-z0-9][a-z0-9-]{0,47}")
# The API sends the API Gateway request id (base64 alphabet, e.g. "HYyJJjMWvHcESUA=").
_REQUEST_ID: Final = re.compile(r"[A-Za-z0-9._:=+/-]{1,128}")


DELEGATION_FLAG_ENV: Final = "SPIN_DELEGATION_ENABLED"


def delegation_enabled(env: Mapping[str, str]) -> bool:
    """Spín delegation is on only for the exact value ``true``; unset or anything else is off."""
    return env.get(DELEGATION_FLAG_ENV, "").strip() == "true"


def is_helper_invocation(payload: Any) -> bool:
    operation = payload.get("operation") if isinstance(payload, Mapping) else None
    return isinstance(operation, str) and operation.startswith(OPERATION_PREFIX)


def _valid_correlation(value: Any) -> str | None:
    return value if isinstance(value, str) and _UUID.fullmatch(value) else None


def correlation_id_from_payload(payload: Any, context: Any, new_id: Callable[[], str]) -> str:
    """The payload's correlation id when it is a lowercase UUID, else the header's, else new."""
    if isinstance(payload, Mapping) and (found := _valid_correlation(payload.get("correlationId"))):
        return found
    headers: Mapping[str, str] = getattr(context, "request_headers", None) or {}
    wanted = CORRELATION_HEADER.lower()
    for name, value in headers.items():
        if name.lower() == wanted and (found := _valid_correlation(value)):
            return found
    return new_id()


def handle_helper_invocation(
    payload: Any,
    access_token: str,
    deps: HelperDeps,
    cache: IdempotencyCache | None = None,
    fallback_correlation_id: str | None = None,
) -> HelperResult:
    """Route one envelope. Pure over its injected dependencies."""
    correlation_id = (
        (_valid_correlation(payload.get("correlationId")) if isinstance(payload, Mapping) else None)
        or fallback_correlation_id
        or str(uuid.uuid4())
    )

    logged_operation = (
        payload.get("operation")
        if isinstance(payload, Mapping) and payload.get("operation") in OPERATIONS
        else UNKNOWN_OPERATION
    )

    def reject(code: str) -> HelperResult:
        result = error_result(code, correlation_id)
        log_outcome(logged_operation, result, correlation_id)
        return result

    def bad() -> HelperResult:
        return reject("VALIDATION_ERROR")

    if not isinstance(payload, Mapping) or set(payload) != ENVELOPE_KEYS:
        return bad()
    operation, request = payload["operation"], payload["request"]
    caller, project_id = payload["caller"], payload["projectId"]
    if (
        operation not in OPERATIONS
        or not isinstance(request, Mapping)
        or not isinstance(payload["requestId"], str)
        or _REQUEST_ID.fullmatch(payload["requestId"]) is None
        or _valid_correlation(payload["correlationId"]) is None
        or not isinstance(project_id, str)
        or _PROJECT_ID.fullmatch(project_id) is None
        or (request.get("projectId") != project_id and operation != "helper.memory.write")
        or (operation == "helper.memory.write" and "projectId" in request)
        or not isinstance(caller, Mapping)
        or set(caller) != {"sub"}
        or not isinstance(caller["sub"], str)
    ):
        return bad()
    try:
        token_sub = caller_subject(access_token)
    except InvalidIdentity:
        return reject("UNAUTHENTICATED")
    if not hmac.compare_digest(token_sub.encode(), caller["sub"].encode()):
        return reject("FORBIDDEN")
    if operation == "helper.chat":
        return run_helper_chat(request, access_token, correlation_id, deps, cache)
    if operation == "helper.memory.list":
        return run_memory_list(request, access_token, correlation_id, deps)
    if operation == "helper.memory.write":
        return run_memory_write(request, access_token, project_id, correlation_id, deps)
    return run_memory_clear(request, access_token, correlation_id, deps, cache)


def invoke_helper(
    payload: Any,
    context: Any,
    deps: HelperDeps,
    cache: IdempotencyCache | None,
    new_id: Callable[[], str] = lambda: str(uuid.uuid4()),
) -> dict[str, Any]:
    """The runtime-facing function: token from ``context``, correlation from the payload.

    Always returns one JSON-serializable dict that is a valid ``HelperChatResponse``, memory
    response or ``ErrorEnvelope``. Nothing is raised: AgentCore would answer a raised exception
    with its own ``{"error": ...}`` body, which the API cannot read.
    """
    try:
        correlation_id = correlation_id_from_payload(payload, context, new_id)
    except Exception:
        correlation_id = new_id()
    operation = (
        payload["operation"]
        if isinstance(payload, Mapping) and payload.get("operation") in OPERATIONS
        else UNKNOWN_OPERATION
    )
    try:
        try:
            token = access_token_from_context(context)
        except MissingAccessToken:
            result = error_result("UNAUTHENTICATED", correlation_id)
            log_outcome(operation, result, correlation_id)
            return result.body
        return handle_helper_invocation(payload, token, deps, cache, correlation_id).body
    except Exception:
        return unexpected_result(operation, correlation_id).body


def helper_unavailable(payload: Any, context: Any, new_id: Callable[[], str]) -> dict[str, Any]:
    """The reply while the Helper is not configured (no guardrail): fail closed, say so."""
    try:
        correlation_id = correlation_id_from_payload(payload, context, new_id)
    except Exception:
        correlation_id = new_id()
    result = error_result("SERVICE_UNAVAILABLE", correlation_id, category="CONFIG")
    log_outcome(UNKNOWN_OPERATION, result, correlation_id)
    return result.body


def build_live_deps(env: Mapping[str, str] | None = None) -> HelperDeps:  # pragma: no cover
    """Live dependencies: Bedrock model, AgentCore Memory and the SimTJ read client."""
    import boto3
    from strands.models import BedrockModel

    from simtj_planning_agent.helper.memory_records import BotoMemoryRecords
    from simtj_planning_agent.helper.session import build_session_manager
    from simtj_planning_agent.tools.simtj_client import SimtjReadClient, load_api_base_url

    config = HelperConfig.from_env(os.environ if env is None else env)
    base_url = load_api_base_url(boto3.client("ssm", region_name=config.region), config.env_name)

    def client_factory(_project_id: str, token: str, correlation_id: str) -> SimtjReadClient:
        return SimtjReadClient(base_url, token, correlation_id, config.region)

    def memory_records() -> BotoMemoryRecords:
        return BotoMemoryRecords(
            boto3.client("bedrock-agentcore", region_name=config.region), config.memory_id
        )

    return HelperDeps(
        model=lambda: BedrockModel(**config.bedrock_model_kwargs()),
        client_factory=client_factory,
        session_factory=lambda session_id, actor: build_session_manager(
            memory_id=config.memory_id,
            region=config.region,
            session_id=session_id,
            actor_id=actor,
        ),
        memory_port=memory_records,
        memory_writer=memory_records,
        model_id=config.model_id,
        random_bytes=os.urandom,
        delegation_enabled=delegation_enabled(os.environ if env is None else env),
    )
