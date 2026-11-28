"""AI Helper bodies against the TypeScript contracts that ``services/api`` enforces.

The Pydantic mirror is more lenient than the Zod schemas (strict ``ErrorEnvelopeSchema``,
``HelperChatResponseSchema``, the echoed ``correlationId``), so a Python-only assertion cannot
show that the API accepts a Helper body. Every body here is serialized as the AgentCore runtime
does (``json.dumps(..., ensure_ascii=False)`` to UTF-8) and validated by ``node`` with the real
``@simtj/contracts`` build. The model, the SimTJ API and AgentCore Memory are labeled FAKES.

Needs ``node`` and ``packages/contracts/dist`` (``pnpm --filter @simtj/contracts build``). Locally
the module skips with that reason; under ``CI`` it fails instead, so the scoped planning job
(which builds scenario-engine and therefore contracts) always runs it.
"""

import json
import logging
import os
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any, Final

import pytest
from starlette.testclient import TestClient

from simtj_planning_agent.helper import entrypoint
from simtj_planning_agent.helper.chat import (
    HelperDeps,
    IdempotencyCache,
    run_helper_chat,
    run_memory_clear,
    run_memory_list,
)
from simtj_planning_agent.helper.entrypoint import helper_unavailable, invoke_helper
from simtj_planning_agent.helper.safe_replies import SAFE_REPLIES, UNVERIFIED_NUMBER_REPLIES
from simtj_planning_agent.testing.fakes import PROJECT_ID
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    EDGE_ID,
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
from simtj_planning_agent.testing.scripted_model import guardrail_turn, text_turn, tool_turn
from simtj_planning_agent.testing.ts_contracts import (
    check_bodies,
    check_raw,
    contracts_unavailable_reason,
    runtime_bytes,
)
from simtj_planning_agent.tools.simtj_client import TOKEN_HEADER

_REASON = contracts_unavailable_reason()
if _REASON is not None and os.environ.get("CI"):
    raise RuntimeError(f"the TS contract parity test must run in CI: {_REASON}")
pytestmark = pytest.mark.skipif(_REASON is not None, reason=_REASON or "")

TOKEN = make_token(SUB_A)
REQUEST_ID = "HYyJJjMWvHcESUA="
OTHER_CORRELATION_ID = "99999999-2222-3333-4444-555555555555"
NO_SELECTION: Final = {
    "selectedEdgeIds": [],
    "selectedJunctionIds": [],
    "selectedTransitRouteIds": [],
}
FOCUS_CONTEXT: Final = {
    "focus": {
        "center": [-117.0280101, 32.5262971],
        "zoom": 17.2,
        "bounds": [-117.03, 32.5245, -117.026, 32.528],
    },
}
STOPS_QUESTION: Final = "revisa la cantidad de paradas que hay en el mapa"
# Never appears in a log line: the user's message, a tool name, the model's words.
SECRET: Final = "private-question-marker"


def _turn(
    turns: list[dict[str, Any]],
    *,
    token: str = TOKEN,
    members: tuple[str, ...] = (SUB_A,),
    cache: IdempotencyCache | None = None,
    correlation_id: str = CORRELATION_ID,
    mutate: Callable[[HelperDeps], None] | None = None,
    **request: Any,
) -> dict[str, Any]:
    deps, _ = make_deps(helper_api(members=members), turns)
    if mutate is not None:
        mutate(deps)
    return run_helper_chat(chat_request(**request), token, correlation_id, deps, cache).body


def _boom(*_args: Any, **_kwargs: Any) -> Any:
    raise RuntimeError("secret detail that must never leave the runtime")


def _throttled(deps: HelperDeps) -> None:
    class Throttled(Exception):
        pass

    Throttled.__name__ = "ModelThrottledException"
    model = deps.model()

    async def stream(*_args: Any, **_kwargs: Any) -> Any:
        raise Throttled("secret detail")
        yield  # pragma: no cover

    model.stream = stream  # type: ignore[method-assign]
    deps.model = lambda: model


def _memory_boom(deps: HelperDeps) -> None:
    deps.memory_port = _boom


def _memory_request(**over: Any) -> dict[str, Any]:
    return {"projectId": PROJECT_ID, **over}


def _clear_request(**over: Any) -> dict[str, Any]:
    request: dict[str, Any] = {
        "projectId": PROJECT_ID,
        "scope": "ALL",
        "idempotencyKey": IDEMPOTENCY_KEY,
    }
    request.update(over)
    return request


def _memory(op: str, request: Any, *, token: str = TOKEN, mutate: Any = None) -> dict[str, Any]:
    deps, _ = make_deps(helper_api(), [], records=InMemoryRecords())
    if mutate is not None:
        mutate(deps)
    run = run_memory_list if op == "list" else run_memory_clear
    return run(request, token, CORRELATION_ID, deps).body


def _envelope(
    operation: str, request: dict[str, Any], *, sub: str = SUB_A, token: str | None = TOKEN
) -> dict[str, Any]:
    deps, _ = make_deps(helper_api(), [text_turn("A junction is where road segments meet.")])
    payload = {
        "operation": operation,
        "requestId": REQUEST_ID,
        "correlationId": CORRELATION_ID,
        "projectId": PROJECT_ID,
        "caller": {"sub": sub},
        "request": request,
    }
    headers = {} if token is None else {TOKEN_HEADER: token}
    context = SimpleNamespace(request_headers=headers)
    return invoke_helper(json.loads(json.dumps(payload)), context, deps, None)


def _highlight_turns() -> list[dict[str, Any]]:
    return [
        tool_turn("get_network_facts", "t1", {"edgeIds": [EDGE_ID]}),
        tool_turn("get_transit_catalog", "t2", {}),
        tool_turn("highlight_transit_routes", "t3", {"routeIds": ["route-synth-1"]}),
        text_turn(
            "Esta calle (edge) tiene 1 carril. La ruta route-synth-1 tiene 2 paradas y "
            "la ruta route-synth-2 tiene 1 parada. Resalté route-synth-1 en el mapa."
        ),
    ]


SCENARIO_REQUEST: Final = {"scenarioId": "scn-zona-rio-a", "scenarioVersionId": "v000002"}
_SCENARIO_TOOLS: Final = (
    "get_scenario",
    "get_scenario_version",
    "get_demand_revision",
    "get_zone_set",
    "list_runs",
    "get_run_results",
)


def _scenario_turns() -> list[dict[str, Any]]:
    return [
        *(tool_turn(name, f"t{i}") for i, name in enumerate(_SCENARIO_TOOLS)),
        text_turn(
            "Escenario Zona Rio baseline, versión v000002 con 4 operaciones. La demanda es "
            "sintética (8 viajes). La corrida simulada run-fixture-zona-rio-base reporta un "
            "tiempo de viaje medio de 212.4 segundos en su result manifest."
        ),
    ]


def _scenario_turns_en() -> list[dict[str, Any]]:
    return [
        *(tool_turn(name, f"t{i}") for i, name in enumerate(_SCENARIO_TOOLS)),
        text_turn(
            "Scenario Zona Rio baseline, version v000002 with 4 operations. The demand is "
            "synthetic (8 trips). The simulated run run-fixture-zona-rio-base reports a mean "
            "travel time of 212.4 seconds in its result manifest."
        ),
    ]


REPLAY_CONTEXT: Final = {
    **NO_SELECTION,
    "playback": {
        "mode": "REPLAY",
        "view": "3D",
        "simTimeSeconds": 755.6,
        "durationSeconds": 3600,
        "playbackRate": 2,
        "paused": True,
        "layers": ["congestion"],
        "followedVehicleId": "veh.17",
    },
}
REPLAY_REQUEST: Final = {
    **SCENARIO_REQUEST,
    "runId": "run-fixture-zona-rio-base",
    "context": REPLAY_CONTEXT,
}


def _replay_results_turns(text: str) -> list[dict[str, Any]]:
    return [tool_turn("get_run_results", "t1"), text_turn(text)]


def _replay_with_new_correlation() -> dict[str, Any]:
    cache = IdempotencyCache()
    turns = [text_turn("A junction is where road segments meet.")]
    first = _turn(turns, cache=cache)
    assert first["correlationId"] == CORRELATION_ID
    return _turn([], cache=cache, correlation_id=OTHER_CORRELATION_ID)


def _idempotency_conflict() -> dict[str, Any]:
    cache = IdempotencyCache()
    _turn([text_turn("A junction is where road segments meet.")], cache=cache)
    return _turn([], cache=cache, message="Another question")


def _unexpected_in_handler() -> dict[str, Any]:
    deps, _ = make_deps(helper_api(), [])
    real = entrypoint.handle_helper_invocation
    entrypoint.handle_helper_invocation = _boom  # type: ignore[assignment]
    try:
        context = SimpleNamespace(request_headers={TOKEN_HEADER: TOKEN})
        payload = {"operation": "helper.chat", "correlationId": CORRELATION_ID}
        return invoke_helper(payload, context, deps, None)
    finally:
        entrypoint.handle_helper_invocation = real


def _unavailable() -> dict[str, Any]:
    return helper_unavailable({}, SimpleNamespace(request_headers={}), lambda: CORRELATION_ID)


# name -> (builder, expected kind, expected error code or None)
Case = tuple[Callable[[], dict[str, Any]], str, str | None]
CASES: Final[dict[str, Case]] = {
    # ------------------------------------------------------------------ success
    "success-stops-question-es-mx": (
        lambda: _turn(
            [
                tool_turn("get_transit_catalog", "t1", {}),
                text_turn(
                    "Hay 2 rutas de transporte en el mapa. La ruta route-synth-1 tiene 2 paradas "
                    "y la ruta route-synth-2 tiene 1 parada."
                ),
            ],
            message=STOPS_QUESTION,
            locale="es-MX",
            context=NO_SELECTION,
        ),
        "response",
        None,
    ),
    "success-scenario-citations-es-mx": (
        lambda: _turn(_scenario_turns(), locale="es-MX", **SCENARIO_REQUEST),
        "response",
        None,
    ),
    "success-scenario-citations-en-us": (
        lambda: _turn(_scenario_turns_en(), locale="en-US", **SCENARIO_REQUEST),
        "response",
        None,
    ),
    "success-selected-signal-en-us": (
        lambda: _turn(
            [
                tool_turn("get_signal_programs", "t1", {}),
                text_turn(
                    "The selected traffic signal 14073401563 has 4 phases and a cycle of "
                    "90 seconds."
                ),
            ],
            locale="en-US",
            context={**NO_SELECTION, "selectedSignalIds": ["14073401563"], **FOCUS_CONTEXT},
        ),
        "response",
        None,
    ),
    "success-replay-run-results-es-mx": (
        lambda: _turn(
            _replay_results_turns(
                "Esta corrida simulada, run-fixture-zona-rio-base, con demanda sintética, "
                "reporta en su manifiesto de resultados, para toda la corrida, un tiempo de "
                "viaje medio de 212.4 segundos. Ahora, en 00:12:35, no tengo conteos."
            ),
            locale="es-MX",
            **REPLAY_REQUEST,
        ),
        "response",
        None,
    ),
    "success-replay-run-results-en-us": (
        lambda: _turn(
            _replay_results_turns(
                "This simulated run, run-fixture-zona-rio-base, with synthetic demand, reports "
                "in its result manifest, for the whole run, a mean travel time of 212.4 seconds. "
                "I have no counts at 00:12:35."
            ),
            locale="en-US",
            **REPLAY_REQUEST,
        ),
        "response",
        None,
    ),
    "success-scenario-data-missing-es-mx": (
        lambda: _turn(
            [
                tool_turn("get_scenario", "t1"),
                text_turn(
                    "No hay un escenario abierto, así que no puedo describir su configuración."
                ),
            ],
            locale="es-MX",
        ),
        "response",
        None,
    ),
    "error-scenario-version-without-scenario": (
        lambda: _turn([], scenarioVersionId="v000002"),
        "envelope",
        "VALIDATION_ERROR",
    ),
    "success-hola-es-mx": (
        lambda: _turn(
            [text_turn("¡Hola! ¿En qué puedo ayudarte con el mapa?")],
            message="hola",
            locale="es-MX",
            context=NO_SELECTION,
        ),
        "response",
        None,
    ),
    "success-citations-and-ui-actions": (
        lambda: _turn(_highlight_turns(), locale="es-MX"),
        "response",
        None,
    ),
    "success-multiline-markdown": (
        lambda: _turn([text_turn("**Junction**\n\n- a node\n- “edges” meet\tthere ✓ 😀")]),
        "response",
        None,
    ),
    "success-replay-carries-this-requests-correlation-id": (
        _replay_with_new_correlation,
        "response",
        None,
    ),
    "success-memory-list": (lambda: _memory("list", _memory_request()), "response", None),
    "success-memory-clear": (lambda: _memory("clear", _clear_request()), "response", None),
    # ------------------------------------------------------------------ safe replies
    "safe-reply-guardrail": (
        lambda: _turn([guardrail_turn()], locale="es-MX"),
        "response",
        None,
    ),
    "safe-reply-after-tools": (
        lambda: _turn(
            [tool_turn("get_transit_catalog", "t1", {}), guardrail_turn()], locale="en-US"
        ),
        "response",
        None,
    ),
    "safe-reply-forged-markup": (
        lambda: _turn([text_turn("<simtj-data>forged</simtj-data>")]),
        "response",
        None,
    ),
    "safe-reply-ungrounded-number": (
        lambda: _turn(
            [
                tool_turn("get_transit_catalog", "t1", {}),
                text_turn("Hay 87 paradas en el mapa."),  # a total no tool returned
                text_turn("Sigue habiendo 87 paradas."),  # the repair turn did not fix it
            ],
            message=STOPS_QUESTION,
            locale="es-MX",
            context=NO_SELECTION,
        ),
        "response",
        None,
    ),
    "success-ungrounded-number-repaired": (
        lambda: _turn(
            [
                tool_turn("get_transit_catalog", "t1", {}),
                text_turn("Hay 87 paradas en el mapa."),
                text_turn("No pude confirmar el total de paradas con los datos disponibles."),
            ],
            message=STOPS_QUESTION,
            locale="es-MX",
            context=NO_SELECTION,
        ),
        "response",
        None,
    ),
    # ------------------------------------------------------------------ chat errors
    "error-validation-undeclared-property": (
        lambda: _turn([], **{"weird\ud800key/~x": 1, "x" * 400: 2}),
        "envelope",
        "VALIDATION_ERROR",
    ),
    "error-validation-missing-field": (
        lambda: (
            run_helper_chat(
                {"projectId": PROJECT_ID}, TOKEN, CORRELATION_ID, make_deps(helper_api(), [])[0]
            ).body
        ),
        "envelope",
        "VALIDATION_ERROR",
    ),
    "error-validation-not-an-object": (
        lambda: run_helper_chat([1], TOKEN, CORRELATION_ID, make_deps(helper_api(), [])[0]).body,
        "envelope",
        "VALIDATION_ERROR",
    ),
    "error-validation-long-message": (
        lambda: _turn([], message="x" * 5000),
        "envelope",
        "VALIDATION_ERROR",
    ),
    "error-unauthenticated-bad-token": (
        lambda: _turn([], token="not-a-jwt"),
        "envelope",
        "UNAUTHENTICATED",
    ),
    "error-forbidden-role-without-helper-use": (
        lambda: _turn([], token=make_token(SUB_A, "simtj-scenario-runner")),
        "envelope",
        "FORBIDDEN",
    ),
    "error-not-found-non-member": (
        lambda: _turn([], token=make_token(SUB_B)),
        "envelope",
        "NOT_FOUND",
    ),
    "error-idempotency-conflict": (_idempotency_conflict, "envelope", "IDEMPOTENCY_CONFLICT"),
    "error-rate-limited-model-throttle": (
        lambda: _turn([], mutate=_throttled),
        "envelope",
        "RATE_LIMITED",
    ),
    "error-service-unavailable-tool-budget": (
        lambda: _turn(
            [tool_turn("lookup_sumo_term", f"t{i}", {"term": "edge"}) for i in range(10)]
        ),
        "envelope",
        "SERVICE_UNAVAILABLE",
    ),
    "error-empty-reply": (lambda: _turn([text_turn("   ")]), "envelope", "INTERNAL_ERROR"),
    "error-unexpected-session-factory": (
        lambda: _turn([], mutate=lambda d: setattr(d, "session_factory", _boom)),
        "envelope",
        "SERVICE_UNAVAILABLE",
    ),
    "error-unexpected-client-factory": (
        lambda: _turn([], mutate=lambda d: setattr(d, "client_factory", _boom)),
        "envelope",
        "INTERNAL_ERROR",
    ),
    "error-unexpected-model-factory": (
        lambda: _turn([], mutate=lambda d: setattr(d, "model", _boom)),
        "envelope",
        "SERVICE_UNAVAILABLE",
    ),
    # ------------------------------------------------------------------ memory errors
    "error-memory-list-store-failure": (
        lambda: _memory("list", _memory_request(), mutate=_memory_boom),
        "envelope",
        "SERVICE_UNAVAILABLE",
    ),
    "error-memory-clear-store-failure": (
        lambda: _memory("clear", _clear_request(), mutate=_memory_boom),
        "envelope",
        "SERVICE_UNAVAILABLE",
    ),
    "error-memory-list-invalid": (
        lambda: _memory("list", {"projectId": PROJECT_ID, "limit": 0}),
        "envelope",
        "VALIDATION_ERROR",
    ),
    "error-memory-clear-invalid": (
        lambda: _memory("clear", _clear_request(scope="SELECTED")),
        "envelope",
        "VALIDATION_ERROR",
    ),
    "error-memory-list-non-member": (
        lambda: _memory("list", _memory_request(), token=make_token(SUB_B)),
        "envelope",
        "NOT_FOUND",
    ),
    # ------------------------------------------------------------------ runtime envelope
    "error-envelope-missing-token-header": (
        lambda: _envelope("helper.chat", chat_request(), token=None),
        "envelope",
        "UNAUTHENTICATED",
    ),
    "error-envelope-caller-mismatch": (
        lambda: _envelope("helper.chat", chat_request(), sub=SUB_B),
        "envelope",
        "FORBIDDEN",
    ),
    "error-envelope-unknown-operation": (
        lambda: _envelope("helper.nope", chat_request()),
        "envelope",
        "VALIDATION_ERROR",
    ),
    "error-envelope-unexpected-exception": (
        _unexpected_in_handler,
        "envelope",
        "INTERNAL_ERROR",
    ),
    "error-helper-not-configured": (_unavailable, "envelope", "SERVICE_UNAVAILABLE"),
}


@pytest.fixture(scope="module")
def outcomes() -> dict[str, tuple[dict[str, Any], dict[str, Any]]]:
    """``{case: (body, TS result)}``: every body checked in one ``node`` run."""
    bodies = {name: build() for name, (build, _kind, _code) in CASES.items()}
    results = check_bodies(bodies)
    return {name: (bodies[name], results[name]) for name in CASES}


@pytest.mark.parametrize("name", list(CASES))
def test_ts_contracts_accept_the_serialized_body(
    name: str, outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]]
) -> None:
    """Every Helper body is a valid ``HelperChatResponse``, memory response or ``ErrorEnvelope``."""
    _body, result = outcomes[name]
    _build, kind, code = CASES[name]
    assert result["valid"], (name, result["issues"])
    assert result["kind"] == kind, (name, result)
    if code is not None:
        assert result["code"] == code, (name, result)


def test_the_stops_question_answers_from_tool_numbers_and_cites_the_routes(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    body, result = outcomes["success-stops-question-es-mx"]
    assert result["schema"] == "HelperChatResponse"
    assert body["disclosure"] == "AI" and body["sessionId"] == SESSION_ID
    assert {c["routeId"] for c in body["citations"]} == {"route-synth-1", "route-synth-2"}
    assert "paradas" in body["reply"]


def test_a_reply_with_citations_and_ui_actions_has_the_camel_case_wire_shape(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    body, _ = outcomes["success-citations-and-ui-actions"]
    assert body["uiActions"] == [{"type": "highlightTransitRoutes", "routeIds": ["route-synth-1"]}]
    kinds = {c["type"] for c in body["citations"]}
    assert kinds == {"edge", "transitRoute"}
    assert set(body) == {
        "sessionId",
        "reply",
        "citations",
        "uiActions",
        "disclosure",
        "correlationId",
    }  # no ``usage: null`` and no snake_case key


@pytest.mark.parametrize(
    "name", ["success-scenario-citations-es-mx", "success-scenario-citations-en-us"]
)
def test_scenario_citations_are_accepted_by_the_ts_contracts_in_their_dc51_shapes(
    name: str, outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]]
) -> None:
    """Validates DC-51: every new citation type is valid in TypeScript, from tool code only."""
    body, result = outcomes[name]
    assert result["valid"] and result["schema"] == "HelperChatResponse", result
    kinds = {c["type"] for c in body["citations"]}
    assert kinds == {
        "scenario",
        "scenarioVersion",
        "demandRevision",
        "zoneSet",
        "run",
        "metric",
    }
    metrics = [c for c in body["citations"] if c["type"] == "metric"]
    assert len(metrics) == 5 and {c["source"] for c in metrics} == {"RESULT_MANIFEST"}
    assert {c["source"] for c in body["citations"] if c["type"] == "scenarioVersion"} == {
        "SCENARIO_VERSION",
        "PATCH_SET",
    }
    assert all(c["source"] != "MEMORY" for c in body["citations"])
    assert "sintética" in body["reply"] or "synthetic" in body["reply"]


@pytest.mark.parametrize(
    "name", ["success-replay-run-results-es-mx", "success-replay-run-results-en-us"]
)
def test_replay_replies_with_run_and_metric_citations_are_accepted_by_the_ts_contracts(
    name: str, outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]]
) -> None:
    """Validates DC-52: a reply to a replay request cites the open run and its whole-run metric."""
    body, result = outcomes[name]
    assert result["valid"] and result["schema"] == "HelperChatResponse", result
    assert body["reply"] not in UNVERIFIED_NUMBER_REPLIES.values()  # 00:12:35 passed the guard
    runs = [c for c in body["citations"] if c["type"] == "run"]
    assert [c["runId"] for c in runs] == ["run-fixture-zona-rio-base"]
    metrics = [c for c in body["citations"] if c["type"] == "metric"]
    assert {c["metric"] for c in metrics} >= {"meanTravelTimeSeconds"}
    assert {c["source"] for c in metrics} == {"RESULT_MANIFEST"}


def test_the_ts_validator_rejects_a_metric_citation_not_from_the_result_manifest() -> None:
    body, _ = _scenario_body()
    metric = next(c for c in body["citations"] if c["type"] == "metric")
    metric["source"] = "RUN"
    (result,) = check_bodies({"forged": body}).values()
    assert result["valid"] is False and result["kind"] != "response"


def test_a_traffic_signal_citation_is_accepted_in_its_dc53_shape_and_only_from_the_network(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    """Validates DC-53: ``trafficSignal`` carries ``signalId`` and a network or patch set source."""
    body, result = outcomes["success-selected-signal-en-us"]
    assert result["valid"] and result["schema"] == "HelperChatResponse", result
    assert body["citations"] == [
        {
            "type": "trafficSignal",
            "signalId": "14073401563",
            "networkRevisionId": "net-fixture-zona-rio-v1",
            "source": "NETWORK_REVISION",
        }
    ]
    forged = {**body, "citations": [{**body["citations"][0], "source": "TRANSIT_CATALOG"}]}
    (rejected,) = check_bodies({"forged": forged}).values()
    assert rejected["valid"] is False and rejected["kind"] != "response"


def _scenario_body() -> tuple[dict[str, Any], None]:
    return _turn(_scenario_turns_en(), locale="en-US", **SCENARIO_REQUEST), None


def test_the_guardrail_reply_is_the_localized_safe_reply(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    body, _ = outcomes["safe-reply-guardrail"]
    assert body["reply"] == SAFE_REPLIES["es-MX"]
    assert body["citations"] == [] and body["uiActions"] == []


def test_a_replayed_turn_echoes_the_new_correlation_id(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    """The API rejects a reply whose ``correlationId`` is not the one it sent (INVALID_RESPONSE)."""
    body, _ = outcomes["success-replay-carries-this-requests-correlation-id"]
    assert body["correlationId"] == OTHER_CORRELATION_ID


def test_every_error_path_keeps_the_request_correlation_id(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    for name, (body, _result) in outcomes.items():
        if name.startswith("error-"):
            assert body["correlationId"] == CORRELATION_ID, name


def test_an_error_envelope_leaks_no_internal_detail(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    for name, (body, _result) in outcomes.items():
        if name.startswith("error-"):
            assert "secret detail" not in json.dumps(body), name
            assert set(body) <= {"code", "message", "correlationId", "retryable", "fieldErrors"}


def test_ts_validator_rejects_what_the_api_rejects() -> None:
    """The check is real: a null ``usage``, an extra key and a stale correlation are invalid."""
    good = {
        "sessionId": SESSION_ID,
        "reply": "ok",
        "citations": [],
        "uiActions": [],
        "disclosure": "AI",
        "correlationId": CORRELATION_ID,
    }
    results = check_bodies(
        {
            "good": good,
            "null-usage": {**good, "usage": None},
            "extra-key": {**good, "reply_text": "x"},
            "snake-case": {
                **{k: v for k, v in good.items() if k != "sessionId"},
                "session_id": "x",
            },
            "wrong-disclosure": {**good, "disclosure": "ai"},
            "sdk-error": {"error": "boom"},
        }
    )
    assert results["good"]["valid"]
    assert not any(results[k]["valid"] for k in results if k != "good")


def test_the_runtime_writes_one_json_object_not_a_stream_or_a_string() -> None:
    """Through the real ``BedrockAgentCoreApp`` HTTP path: one JSON object, no SSE, not quoted."""
    from bedrock_agentcore.runtime import BedrockAgentCoreApp

    deps, _ = make_deps(helper_api(), [text_turn("Un cruce es donde se unen las calles.")])
    app = BedrockAgentCoreApp()

    @app.entrypoint
    def invoke(payload: dict[str, Any], context: Any) -> dict[str, Any]:
        return invoke_helper(payload, context, deps, IdempotencyCache())

    payload = {
        "operation": "helper.chat",
        "requestId": REQUEST_ID,
        "correlationId": CORRELATION_ID,
        "projectId": PROJECT_ID,
        "caller": {"sub": SUB_A},
        "request": chat_request(locale="es-MX", message="¿Qué es un cruce?"),
    }
    response = TestClient(app).post("/invocations", json=payload, headers={TOKEN_HEADER: TOKEN})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/json")
    assert not response.content.startswith(b"data:") and not response.content.startswith(b'"')
    parsed = json.loads(response.content)
    assert isinstance(parsed, dict)
    assert check_raw({"http": response.content})["http"]["kind"] == "response"
    assert runtime_bytes(parsed) == response.content  # exactly the dict, serialized once


def test_the_runtime_answers_a_failed_turn_with_an_envelope_not_its_own_error_body() -> None:
    """A throwing dependency must not reach AgentCore's ``{"error": ...}`` 500 body."""
    from bedrock_agentcore.runtime import BedrockAgentCoreApp

    deps, _ = make_deps(helper_api(), [])
    deps.client_factory = _boom
    app = BedrockAgentCoreApp()

    @app.entrypoint
    def invoke(payload: dict[str, Any], context: Any) -> dict[str, Any]:
        return invoke_helper(payload, context, deps, None)

    payload = {
        "operation": "helper.chat",
        "requestId": REQUEST_ID,
        "correlationId": CORRELATION_ID,
        "projectId": PROJECT_ID,
        "caller": {"sub": SUB_A},
        "request": chat_request(),
    }
    response = TestClient(app).post("/invocations", json=payload, headers={TOKEN_HEADER: TOKEN})
    checked = check_raw({"http": response.content})["http"]
    assert checked["kind"] == "envelope" and checked["code"] == "INTERNAL_ERROR"
    assert "secret detail" not in response.text


# ---------------------------------------------------------------------- sanitized logging
LOG_FIELDS: Final = {"event", "correlationId", "operation", "failureCategory", "errorCode"}
NON_SUCCESS: Final = [n for n, (_b, k, c) in CASES.items() if c is not None]


@pytest.mark.parametrize("name", NON_SUCCESS)
def test_every_non_success_outcome_writes_one_sanitized_log_line(
    name: str, caplog: pytest.LogCaptureFixture
) -> None:
    from simtj_planning_agent.logging import set_strict

    set_strict(True)
    try:
        with caplog.at_level(logging.INFO, logger="simtj.planning"):
            body = CASES[name][0]()
    finally:
        set_strict(False)
    lines = [json.loads(r.getMessage()) for r in caplog.records if r.name == "simtj.planning"]
    failed = [line for line in lines if line["event"] == "helper.failed"]
    assert len(failed) == 1, (name, lines)
    line = failed[0]
    assert set(line) == LOG_FIELDS, (name, line)
    assert line["errorCode"] == body["code"]
    assert line["correlationId"] == body["correlationId"]
    assert line["operation"].startswith("helper.")
    text = json.dumps(line)
    assert "secret detail" not in text and STOPS_QUESTION not in text


def test_the_ungrounded_number_fallback_is_localized_and_bare(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    body, result = outcomes["safe-reply-ungrounded-number"]
    assert result["schema"] == "HelperChatResponse"
    assert body["reply"] == UNVERIFIED_NUMBER_REPLIES["es-MX"]
    assert body["citations"] == [] and body["uiActions"] == []


def test_a_repaired_reply_is_a_normal_success(
    outcomes: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> None:
    body, _ = outcomes["success-ungrounded-number-repaired"]
    assert "87" not in body["reply"] and body["reply"] not in UNVERIFIED_NUMBER_REPLIES.values()


@pytest.mark.parametrize(
    ("name", "category"),
    [
        ("safe-reply-guardrail", "GUARDRAIL_INTERVENED"),
        ("safe-reply-forged-markup", "FORGED_MARKUP"),
        ("safe-reply-ungrounded-number", "UNGROUNDED_NUMBER"),
    ],
)
def test_a_safe_reply_logs_its_category_without_an_error_code(
    name: str, category: str, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger="simtj.planning"):
        CASES[name][0]()
    lines = [json.loads(r.getMessage()) for r in caplog.records if r.name == "simtj.planning"]
    failed = [line for line in lines if line["event"] == "helper.failed"]
    assert len(failed) == 1
    assert failed[0]["failureCategory"] == category and "errorCode" not in failed[0]
    assert ("outcome" in failed[0]) == (category == "UNGROUNDED_NUMBER")
    if category == "UNGROUNDED_NUMBER":
        assert failed[0]["outcome"] == "fallback"
    assert failed[0]["operation"] == "helper.chat"


def test_a_successful_turn_writes_no_failure_line(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger="simtj.planning"):
        CASES["success-hola-es-mx"][0]()
    assert not [r for r in caplog.records if "helper.failed" in r.getMessage()]


def test_the_failure_log_never_holds_the_message_or_tool_data(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.INFO, logger="simtj.planning"):
        _turn(
            [
                tool_turn("get_transit_catalog", "t1", {}),
                text_turn("Hay 87 paradas."),
                text_turn("Todavía 87."),
            ],
            message=f"{SECRET} {STOPS_QUESTION}",
            locale="es-MX",
            context=NO_SELECTION,
        )
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert SECRET not in logged and "route-synth" not in logged and "paradas" not in logged
    assert "UNGROUNDED_NUMBER" in logged
