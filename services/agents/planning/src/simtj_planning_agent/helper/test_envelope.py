"""AI Helper runtime envelope: routing, identity binding, correlation and the API contract.

``test_api_payload_round_trip`` builds the payload byte-for-byte as
``services/api/src/adapters/aws/helper-agent.ts`` does (key order, ``runtimeSessionId`` from
``domain/helper-chat.ts``) and sends it through the handler. The model, the SimTJ API and
AgentCore Memory are labeled FAKES; no AWS call is made.
"""

import hashlib
import json
from types import SimpleNamespace
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import parse_contract

from simtj_planning_agent.helper import entrypoint
from simtj_planning_agent.helper.chat import HelperResult, IdempotencyCache
from simtj_planning_agent.helper.entrypoint import (
    CORRELATION_HEADER,
    OPERATIONS,
    correlation_id_from_payload,
    handle_helper_invocation,
    invoke_helper,
    is_helper_invocation,
)
from simtj_planning_agent.helper.identity import actor_id
from simtj_planning_agent.helper.memory import kind_prefix
from simtj_planning_agent.testing.fakes import PROJECT_ID
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    IDEMPOTENCY_KEY,
    SESSION_ID,
    SUB_A,
    SUB_B,
    InMemoryRecords,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scripted_model import text_turn
from simtj_planning_agent.tools.simtj_client import TOKEN_HEADER

MAX_REPLY_BYTES = 262_144
# A realistic API Gateway HTTP API request id (base64 alphabet, trailing "=").
REQUEST_ID = "HYyJJjMWvHcESUA="


def api_payload(operation: str, request: dict[str, Any], sub: str = SUB_A, **over: Any) -> dict:
    """Same keys, same order as ``HelperAgentImpl.send`` in helper-agent.ts."""
    payload = {
        "operation": operation,
        "requestId": REQUEST_ID,
        "correlationId": CORRELATION_ID,
        "projectId": PROJECT_ID,
        "caller": {"sub": sub},
        "request": request,
    }
    payload.update(over)
    return payload


def wire(payload: dict[str, Any]) -> Any:
    """JSON.stringify -> UTF-8 bytes -> what AgentCore hands the entrypoint."""
    return json.loads(json.dumps(payload, separators=(",", ":")).encode("utf-8"))


def chat_runtime_session_id(project_id: str, session_id: str, sub: str) -> str:
    return (
        "helper-" + hashlib.sha256(f"chat\n{project_id}\n{session_id}\n{sub}".encode()).hexdigest()
    )


def memory_runtime_session_id(project_id: str, sub: str) -> str:
    return "helper-" + hashlib.sha256(f"memory\n{project_id}\n{sub}".encode()).hexdigest()


def context(token: str | None, correlation: str | None = None, session: str | None = None) -> Any:
    headers: dict[str, str] = {}
    if token:
        headers[TOKEN_HEADER] = token
    if correlation:
        headers[CORRELATION_HEADER] = correlation
    return SimpleNamespace(request_headers=headers, session_id=session)


# ------------------------------------------------------------------------- routing
def test_routing_is_by_operation_prefix() -> None:
    assert all(is_helper_invocation({"operation": op}) for op in OPERATIONS)
    assert is_helper_invocation({"operation": "helper.unknown"}) is True
    assert is_helper_invocation({"goal": "x", "projectId": PROJECT_ID}) is False
    assert is_helper_invocation({"operation": "plan"}) is False
    assert is_helper_invocation({"helper": {}}) is False
    assert is_helper_invocation({"operation": 5}) is False
    assert is_helper_invocation("text") is False


@pytest.mark.parametrize(
    "mutate",
    [
        lambda p: p.pop("requestId"),
        lambda p: p.pop("caller"),
        lambda p: p.update(extra=1),
        lambda p: p.update(operation="helper.apply"),
        lambda p: p.update(requestId="has space"),
        lambda p: p.update(correlationId="NOT-A-UUID"),
        lambda p: p.update(projectId="prj-other"),  # differs from request.projectId
        lambda p: p.update(projectId="bad"),
        lambda p: p.update(caller={"sub": SUB_A, "extra": 1}),
        lambda p: p.update(caller={"sub": 5}),
        lambda p: p.update(caller="x"),
        lambda p: p.update(request="x"),
    ],
)
def test_envelope_is_closed_and_checked(mutate: Any) -> None:
    payload = api_payload("helper.chat", chat_request())
    mutate(payload)
    deps, _ = make_deps(helper_api(), [])
    result = handle_helper_invocation(wire(payload), make_token(SUB_A), deps)
    assert result.status == 400 and result.body["code"] == "VALIDATION_ERROR"


def test_the_old_helper_envelope_is_no_longer_accepted() -> None:
    deps, _ = make_deps(helper_api(), [])
    old = {"helper": {"op": "chat", "request": chat_request()}}
    body = invoke_helper(old, context(make_token(SUB_A)), deps, None)
    assert body["code"] == "VALIDATION_ERROR"


# -------------------------------------------------------------------- identity
def test_caller_sub_must_equal_the_token_sub() -> None:
    deps, _ = make_deps(helper_api(members=(SUB_A, SUB_B)), [text_turn("x")])
    payload = api_payload("helper.chat", chat_request(), sub=SUB_B)
    result = handle_helper_invocation(wire(payload), make_token(SUB_A), deps)
    assert result.status == 403 and result.body["code"] == "FORBIDDEN"
    assert result.body["correlationId"] == CORRELATION_ID


def test_unreadable_token_is_unauthenticated_and_missing_header_too() -> None:
    deps, _ = make_deps(helper_api(), [])
    payload = wire(api_payload("helper.chat", chat_request()))
    bad = handle_helper_invocation(payload, "not-a-jwt", deps)
    assert bad.status == 401 and bad.body["code"] == "UNAUTHENTICATED"
    body = invoke_helper(payload, context(None), deps, None)
    assert body["code"] == "UNAUTHENTICATED" and body["correlationId"] == CORRELATION_ID


def test_the_token_is_never_read_from_the_payload() -> None:
    deps, _ = make_deps(helper_api(), [])
    payload = api_payload("helper.chat", chat_request(), accessToken=make_token(SUB_A))
    body = invoke_helper(wire(payload), context(None), deps, None)
    assert body["code"] == "UNAUTHENTICATED"  # a payload token is ignored


# ----------------------------------------------------------------- correlation
def test_correlation_comes_from_the_payload_then_the_header_then_a_fresh_id() -> None:
    other = "99999999-2222-3333-4444-555555555555"
    ctx = context(None, other)
    assert correlation_id_from_payload({"correlationId": CORRELATION_ID}, ctx, lambda: "n") == (
        CORRELATION_ID
    )
    assert correlation_id_from_payload({"correlationId": "bad"}, ctx, lambda: "n") == other
    assert correlation_id_from_payload({}, context(None, "bad"), lambda: "fresh") == "fresh"


# ------------------------------------------------------------- API contract test
def test_api_payload_round_trip() -> None:
    """Chat, memory list and memory clear, exactly as the API sends them."""
    records = InMemoryRecords()
    actor = actor_id(PROJECT_ID, SUB_A)
    for n in range(3):
        records.add(f"mem-{n:02d}", f"{kind_prefix(actor, 'semantic')}x", f"note {n}")
    deps, _ = make_deps(helper_api(), [text_turn("A junction is where edges meet.")], records)
    token = make_token(SUB_A)

    chat = chat_request()
    session = chat_runtime_session_id(PROJECT_ID, chat["sessionId"], SUB_A)
    assert len(session) == 71
    reply = invoke_helper(
        wire(api_payload("helper.chat", chat)), context(token, session=session), deps, None
    )
    assert parse_contract("HelperChatResponse", reply).ok
    assert reply["correlationId"] == CORRELATION_ID and reply["sessionId"] == SESSION_ID
    assert len(json.dumps(reply).encode()) <= MAX_REPLY_BYTES

    memory_session = memory_runtime_session_id(PROJECT_ID, SUB_A)
    listing = invoke_helper(
        wire(api_payload("helper.memory.list", {"projectId": PROJECT_ID})),
        context(token, session=memory_session),
        deps,
        None,
    )
    assert parse_contract("HelperMemoryListResponse", listing).ok
    assert listing["projectId"] == PROJECT_ID and len(listing["records"]) == 3
    assert listing["correlationId"] == CORRELATION_ID

    clear = {"projectId": PROJECT_ID, "scope": "ALL", "idempotencyKey": IDEMPOTENCY_KEY}
    cleared = invoke_helper(
        wire(api_payload("helper.memory.clear", clear)),
        context(token, session=memory_session),
        deps,
        None,
    )
    assert parse_contract("HelperMemoryClearResponse", cleared).ok
    assert cleared["deletedCount"] == 3 and cleared["projectId"] == PROJECT_ID
    assert cleared["correlationId"] == CORRELATION_ID


# --------------------------------------------------------- memory idempotency
def run_clear(request: dict[str, Any], token: str, deps: Any, cache: IdempotencyCache) -> Any:
    payload = wire(api_payload("helper.memory.clear", request))
    return handle_helper_invocation(payload, token, deps, cache)


def test_memory_clear_replay_with_the_same_key_deletes_once() -> None:
    records = InMemoryRecords()
    actor = actor_id(PROJECT_ID, SUB_A)
    records.add("mem-00", f"{kind_prefix(actor, 'semantic')}x")
    deps, _ = make_deps(helper_api(), [], records)
    cache = IdempotencyCache()
    clear = {"projectId": PROJECT_ID, "scope": "ALL", "idempotencyKey": IDEMPOTENCY_KEY}
    token = make_token(SUB_A)
    first = run_clear(clear, token, deps, cache)
    # a record arrives after the first clear; a replay must not delete it
    records.add("mem-01", f"{kind_prefix(actor, 'semantic')}y")
    second = run_clear(clear, token, deps, cache)
    assert first.body["deletedCount"] == second.body["deletedCount"] == 1
    assert records.deleted == ["mem-00"]
    other = {**clear, "scope": "SELECTED", "recordIds": ["mem-01"]}
    conflict = run_clear(other, token, deps, cache)
    assert conflict.status == 409 and conflict.body["code"] == "IDEMPOTENCY_CONFLICT"
    assert "mem-01" in records.records


# ------------------------------------------------------------------ properties
_SUBS = st.from_regex(r"[A-Za-z0-9._:@|-]{1,64}", fullmatch=True)


@given(token_sub=_SUBS, claimed=_SUBS)
def test_property_caller_sub_binds_to_token(token_sub: str, claimed: str) -> None:
    """Property: the envelope is accepted past identity only when caller.sub == token sub.

    Validates: helper envelope contract (caller.sub verified against the JWT sub claim).
    """
    deps, _ = make_deps(helper_api(members=()), [])
    payload = wire(api_payload("helper.memory.list", {"projectId": PROJECT_ID}, sub=claimed))
    result = handle_helper_invocation(payload, make_token(token_sub), deps)
    if token_sub != claimed:
        assert result.status == 403 and result.body["correlationId"] == CORRELATION_ID
    else:
        assert result.body["code"] != "FORBIDDEN"
        assert result.body["code"] != "VALIDATION_ERROR"


@given(op=st.sampled_from(OPERATIONS), cid=st.uuids().map(str))
def test_property_correlation_is_echoed_on_every_outcome(op: str, cid: str) -> None:
    """Property: any outcome (success or error) echoes the payload correlationId.

    Validates: helper envelope contract (echo the same correlationId).
    """
    deps, _ = make_deps(helper_api(), [])
    request = {"projectId": PROJECT_ID} if op != "helper.chat" else {"bad": 1}
    payload = wire(api_payload(op, request, correlationId=cid))
    body = invoke_helper(payload, context(make_token(SUB_A)), deps, None)
    assert body["correlationId"] == cid


_BASE64_ID = st.from_regex(r"[A-Za-z0-9+/=]{1,128}", fullmatch=True)


@given(request_id=_BASE64_ID)
def test_property_base64_alphabet_request_ids_pass_envelope_validation(request_id: str) -> None:
    """Property: any 1-128 char base64-alphabet requestId passes the envelope check.
    Validates: helper envelope contract (API Gateway request ids are accepted).
    """
    deps, _ = make_deps(helper_api(members=()), [])
    payload = wire(api_payload("helper.memory.list", {"projectId": PROJECT_ID}))
    payload["requestId"] = request_id
    result = handle_helper_invocation(payload, make_token(SUB_A), deps)
    assert result.body.get("code") != "VALIDATION_ERROR"


def test_api_gateway_request_id_regression() -> None:
    """Regression: "HYyJJjMWvHcESUA=" was rejected with VALIDATION_ERROR on dev."""
    deps, _ = make_deps(helper_api(), [])
    payload = wire(api_payload("helper.memory.list", {"projectId": PROJECT_ID}))
    payload["requestId"] = "HYyJJjMWvHcESUA="
    result = handle_helper_invocation(payload, make_token(SUB_A), deps)
    assert result.body.get("code") != "VALIDATION_ERROR"
    for bad in ("", "x" * 129, "has space", "a\nb", "a;b"):
        payload["requestId"] = bad
        assert handle_helper_invocation(payload, make_token(SUB_A), deps).status == 400


def test_the_real_failing_dev_request_passes_envelope_validation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The exact request that failed on dev, in an API-shaped envelope (Cognito UUID sub)."""
    request = {
        "projectId": "prj-01m864vk8759tdznerd17vxw9z",
        "areaId": "area-01m88tt3j9xccs445zqffne1xq",
        "networkRevisionId": "net-01m88tt3m3qktvr2eb9agv4qcq",
        "sessionId": "a85d8437-9841-4f45-859e-bb289d4c7ff1",
        "idempotencyKey": "985e3db2-37cf-47a9-a31a-407b6f205523",
        "message": "hi",
        "locale": "es-MX",
        "context": {
            "selectedEdgeIds": [],
            "selectedJunctionIds": [],
            "selectedTransitRouteIds": [],
            "activeTool": "SELECT",
        },
    }
    sub = "5a2f6c1e-90b4-4d7a-8e3c-1f0a9b7d2c64"
    correlation = "0f8fad5b-d9cb-469f-a165-70867728950e"
    assert parse_contract("HelperChatRequest", request).ok
    reached: list[Any] = []

    def fake_chat(req: Any, token: str, cid: str, deps: Any, cache: Any) -> HelperResult:
        reached.append((req, cid))
        return HelperResult(200, {"ok": True})

    monkeypatch.setattr(entrypoint, "run_helper_chat", fake_chat)
    payload = {
        "operation": "helper.chat",
        "requestId": "HYyJJjMWvHcESUA=",
        "correlationId": correlation,
        "projectId": request["projectId"],
        "caller": {"sub": sub},
        "request": request,
    }
    deps, _ = make_deps(helper_api(), [])
    result = handle_helper_invocation(wire(payload), make_token(sub), deps)
    assert result.status == 200 and reached == [(request, correlation)]
