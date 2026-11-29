"""AI Helper chat turn: happy path, invalid input, and boundary integration.

Bedrock and AgentCore are mocked: a SYNTHETIC scripted model replaces the language model and
the Fixture_Api (an in-process FAKE of the SimTJ read API) serves the Zona Río fixture. The
real Strands loop, the real tools and the real validation run. Nothing here proves model
quality; it proves the code around the model.
"""

import copy
import json
import logging
from typing import Any

import pytest
from simtj_contracts import parse_contract

from simtj_planning_agent.helper.chat import (
    MAX_HELPER_TOOL_CALLS,
    HelperResult,
    IdempotencyCache,
    run_helper_chat,
)
from simtj_planning_agent.helper.prompts import PROMPT_VERSION
from simtj_planning_agent.helper.safe_replies import UNVERIFIED_NUMBER_REPLIES
from simtj_planning_agent.testing.fakes import AREA_ID, NETWORK_REVISION_ID, PROJECT_ID
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    EDGE_ID,
    SESSION_ID,
    SIGNALIZED_JUNCTION,
    SUB_A,
    SUB_B,
    SessionLog,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scripted_model import text_turn, tool_turn

TOKEN_A = make_token(SUB_A)


def _chat(
    turns: list[dict[str, Any]],
    request: dict[str, Any] | None = None,
    *,
    token: str = TOKEN_A,
    members: tuple[str, ...] = (SUB_A,),
    sessions: SessionLog | None = None,
    cache: IdempotencyCache | None = None,
) -> tuple[HelperResult, Any]:
    deps, model = make_deps(helper_api(members=members), turns, sessions=sessions)
    result = run_helper_chat(request or chat_request(), token, CORRELATION_ID, deps, cache)
    return result, model


def _valid_response(body: dict[str, Any]) -> None:
    assert parse_contract("HelperChatResponse", body).ok, body


def test_happy_path_explains_an_edge_with_a_citation() -> None:
    result, model = _chat(
        [
            tool_turn("get_network_facts", "t1", {"edgeIds": [EDGE_ID]}),
            text_turn("This road segment (edge) has 1 lane and a speed of 5.56 m/s."),
        ]
    )
    assert result.status == 200
    _valid_response(result.body)
    assert result.body["disclosure"] == "AI"
    assert result.body["correlationId"] == CORRELATION_ID
    assert result.body["sessionId"] == SESSION_ID
    assert result.body["citations"] == [
        {
            "type": "edge",
            "edgeId": EDGE_ID,
            "networkRevisionId": NETWORK_REVISION_ID,
            "source": "NETWORK_REVISION",
        }
    ]
    assert result.body["uiActions"] == []
    assert [s["name"] for s in model.requests[0]["tool_specs"]] == [
        "get_network_facts",
        "get_signal_programs",
        "get_transit_catalog",
        "highlight_transit_routes",
        "lookup_sumo_term",
        "get_focus_area",
        "find_streets",
        "get_scenario",
        "get_scenario_version",
        "get_demand_revision",
        "get_zone_set",
        "list_runs",
        "get_run_results",
    ]


def test_system_prompt_carries_the_truthfulness_rules() -> None:
    _, model = _chat([text_turn("A junction is where road segments meet.")])
    prompt = model.requests[0]["system_prompt"]
    for phrase in (
        "synthetic",
        "simulated",
        "causal or predictive",
        "data is missing",
        "never cite",
    ):
        assert phrase.lower() in prompt.lower()
    assert PROMPT_VERSION.startswith("helper-system@1+")


def test_signal_program_numbers_come_from_the_tool() -> None:
    result, _ = _chat(
        [
            tool_turn("get_signal_programs", "t1", {"junctionIds": [SIGNALIZED_JUNCTION]}),
            text_turn("The signal cycle is 90 seconds, in 4 phases."),
        ]
    )
    assert result.status == 200
    assert result.body["citations"][0]["type"] == "junction"


def _signal_turns(*replies: str) -> list[dict[str, Any]]:
    return [
        tool_turn("get_signal_programs", "t1", {"junctionIds": [SIGNALIZED_JUNCTION]}),
        *(text_turn(r) for r in replies),
    ]


def test_an_ungrounded_number_gets_one_repair_turn_naming_only_the_number() -> None:
    result, model = _chat(
        _signal_turns("The signal cycle is 95 seconds.", "I could not confirm the cycle length.")
    )
    assert result.status == 200 and result.category is None
    _valid_response(result.body)
    assert result.body["reply"] == "I could not confirm the cycle length."
    assert result.body["citations"][0]["type"] == "junction"  # the tool read is kept
    assert len(model.requests) == 3  # tool turn, ungrounded reply, exactly one repair turn
    repair = model.requests[2]["messages"][-1]
    assert repair["role"] == "user"
    assert repair["content"] == [
        {
            "text": "Your reply contained numbers that are not in the tool results: 95. "
            "Rewrite the reply without them, or call a tool to obtain them."
        }
    ]


def test_a_repair_turn_may_call_a_tool_to_obtain_the_number() -> None:
    result, model = _chat(
        [
            tool_turn("lookup_sumo_term", "t1", {"term": "cycle"}),
            text_turn("The signal cycle is 95 seconds."),
            tool_turn("get_signal_programs", "t2", {"junctionIds": [SIGNALIZED_JUNCTION]}),
            text_turn("The signal cycle is 90 seconds."),
        ]
    )
    assert result.status == 200 and result.body["reply"] == "The signal cycle is 90 seconds."
    assert result.body["citations"][0]["type"] == "junction"
    assert len(model.requests) == 4


@pytest.mark.parametrize(
    ("locale", "expected"),
    [("en-US", UNVERIFIED_NUMBER_REPLIES["en-US"]), ("es-MX", UNVERIFIED_NUMBER_REPLIES["es-MX"])],
)
def test_a_failed_repair_is_a_200_localized_reply_not_an_error(locale: str, expected: str) -> None:
    result, model = _chat(
        _signal_turns("The signal cycle is 95 seconds.", "It is still 95 seconds."),
        chat_request(locale=locale),
    )
    assert result.status == 200
    assert result.category == "UNGROUNDED_NUMBER"
    _valid_response(result.body)
    assert result.body["reply"] == expected
    assert result.body["citations"] == [] and result.body["uiActions"] == []
    assert "95" not in str(result.body)
    assert len(model.requests) == 3  # never a second repair


def test_a_blank_repair_reply_is_the_fallback_not_an_empty_reply_error() -> None:
    result, _ = _chat(_signal_turns("The signal cycle is 95 seconds.", "  "))
    assert result.status == 200 and result.category == "UNGROUNDED_NUMBER"


def test_a_spent_tool_budget_during_repair_is_the_fallback() -> None:
    cap = MAX_HELPER_TOOL_CALLS
    turns = [tool_turn("lookup_sumo_term", f"t{i}", {"term": "edge"}) for i in range(1, cap + 1)]
    # The first reply arrives after the capped number of calls; the repair turn asks for one more.
    turns += [
        text_turn("There are 95 of them."),
        tool_turn("lookup_sumo_term", f"t{cap + 1}", {"term": "edge"}),
    ]
    result, _ = _chat(turns)
    assert result.status == 200 and result.category == "UNGROUNDED_NUMBER"


def test_a_repair_turn_counts_in_usage_and_is_logged_as_repaired(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.INFO, logger="simtj.planning"):
        _chat(_signal_turns("The signal cycle is 95 seconds.", "No cycle figure available."))
    lines = [json.loads(r.getMessage()) for r in caplog.records if r.name == "simtj.planning"]
    done = [line for line in lines if line["event"] == "helper.chat.ok"]
    assert len(done) == 1 and done[0]["outcome"] == "repaired"
    assert (done[0]["inputTokens"], done[0]["outputTokens"]) == (1500, 300)  # 3 model calls


def test_grounded_geometry_numbers_are_accepted_without_a_repair_turn() -> None:
    result, model = _chat(
        [
            tool_turn("get_network_facts", "t1", {"edgeIds": [EDGE_ID]}),
            text_turn(
                "This road segment is 14.7 m long with 3 shape points and 1 lane, from "
                "junction 9393312661 to 9393312660. It is straight: 0 bends over 30 degrees."
            ),
        ]
    )
    assert result.status == 200 and result.category is None
    assert "14.7 m" in result.body["reply"]
    assert len(model.requests) == 2


def test_highlight_keeps_only_catalog_routes() -> None:
    result, _ = _chat(
        [
            tool_turn("get_transit_catalog", "t1", {}),
            tool_turn(
                "highlight_transit_routes",
                "t2",
                {"routeIds": ["route-synth-1", "route-made-up"]},
            ),
            text_turn("I highlighted route-synth-1. route-made-up is not in the catalog."),
        ]
    )
    assert result.status == 200
    _valid_response(result.body)
    assert result.body["uiActions"] == [
        {"type": "highlightTransitRoutes", "routeIds": ["route-synth-1"]}
    ]
    assert {c["routeId"] for c in result.body["citations"]} == {"route-synth-1", "route-synth-2"}
    assert all(c["source"] == "TRANSIT_CATALOG" for c in result.body["citations"])


def test_no_highlight_means_no_ui_action() -> None:
    result, _ = _chat(
        [
            tool_turn("highlight_transit_routes", "t1", {"routeIds": ["route-made-up"]}),
            text_turn("That route is not in the catalog."),
        ]
    )
    assert result.status == 200
    assert result.body["uiActions"] == []


def test_missing_network_revision_is_stated_as_missing_data() -> None:
    request = chat_request()
    del request["areaId"], request["networkRevisionId"]
    request["context"] = {
        "selectedEdgeIds": [],
        "selectedJunctionIds": [],
        "selectedTransitRouteIds": [],
    }
    result, model = _chat(
        [
            tool_turn("get_network_facts", "t1", {"edgeIds": [EDGE_ID]}),
            text_turn("I have no network data for this request."),
        ],
        request,
    )
    assert result.status == 200
    assert result.body["citations"] == []
    tool_result = model.requests[1]["messages"][-1]["content"][0]["toolResult"]
    assert "NO_NETWORK_REVISION" in tool_result["content"][0]["text"]


def test_unknown_edge_is_not_cited() -> None:
    result, _ = _chat(
        [
            tool_turn("get_network_facts", "t1", {"edgeIds": ["no-such-edge"]}),
            text_turn("That road segment is not in this network revision."),
        ]
    )
    assert result.status == 200
    assert result.body["citations"] == []


def test_glossary_needs_no_citation() -> None:
    result, _ = _chat(
        [
            tool_turn("lookup_sumo_term", "t1", {"term": "headway"}),
            text_turn("Headway is the time between two consecutive vehicles of a route."),
        ]
    )
    assert result.status == 200
    assert result.body["citations"] == []


def test_reply_is_requested_in_the_request_locale() -> None:
    _, model = _chat(
        [text_turn("Un junction es donde se unen los tramos.")],
        chat_request(locale="es-MX", message="¿Qué es un junction?"),
    )
    first_user = model.requests[0]["messages"][0]["content"][0]["text"]
    assert "es-MX" in first_user and "Mexican Spanish" in first_user


# --------------------------------------------------------------------- invalid input


@pytest.mark.parametrize(
    "mutate",
    [
        lambda r: r.update(extra="field"),
        lambda r: r.update(message=""),
        lambda r: r.update(locale="fr-FR"),
        lambda r: r["context"].update(unknown=1),
        lambda r: r.update(userId="someone-else"),
        lambda r: r.pop("networkRevisionId"),  # a selected edge needs its revision
    ],
)
def test_invalid_request_is_rejected_with_a_stable_code(mutate: Any) -> None:
    request = copy.deepcopy(chat_request())
    mutate(request)
    result, model = _chat([], request)
    assert result.status == 400
    assert result.body["code"] == "VALIDATION_ERROR"
    assert result.body["correlationId"] == CORRELATION_ID
    assert model.requests == []  # the model never ran


def test_non_object_payload_is_rejected() -> None:
    deps, _ = make_deps(helper_api(), [])
    result = run_helper_chat("hello", TOKEN_A, CORRELATION_ID, deps)
    assert result.status == 400


def test_a_non_member_gets_the_shared_not_found() -> None:
    result, model = _chat([], token=make_token(SUB_B), members=(SUB_A,))
    assert result.status == 404
    assert result.body["code"] == "NOT_FOUND"
    assert model.requests == []


def test_a_token_without_sub_is_unauthenticated() -> None:
    result, _ = _chat([], token="not-a-jwt")
    assert result.status == 401
    assert result.body["code"] == "UNAUTHENTICATED"


def test_throttle_maps_to_a_retryable_rate_limit() -> None:
    class Throttled(Exception):
        pass

    Throttled.__name__ = "ModelThrottledException"
    deps, model = make_deps(helper_api(), [])

    async def boom(*args: Any, **kwargs: Any) -> Any:
        raise Throttled("secret detail")
        yield  # pragma: no cover

    model.stream = boom  # type: ignore[method-assign]
    result = run_helper_chat(chat_request(), TOKEN_A, CORRELATION_ID, deps)
    assert result.status == 429
    assert result.body["retryable"] is True
    assert "secret detail" not in str(result.body)


def test_tool_budget_stops_a_runaway_loop() -> None:
    turns = [tool_turn("lookup_sumo_term", f"t{i}", {"term": "edge"}) for i in range(10)]
    result, _ = _chat(turns)
    assert result.status == 503
    assert result.body["code"] == "SERVICE_UNAVAILABLE"


# --------------------------------------------------------------------- memory and sessions


def test_session_manager_is_keyed_by_session_and_project_scoped_actor() -> None:
    sessions = SessionLog()
    _chat([text_turn("A junction is where edges meet.")], sessions=sessions)
    ((session_id, actor),) = sessions.calls
    assert session_id == SESSION_ID
    assert actor.startswith(f"{PROJECT_ID}-u-")
    assert SUB_A not in actor  # the raw subject never reaches a namespace


def test_actor_differs_by_caller_and_by_project() -> None:
    a, b = SessionLog(), SessionLog()
    _chat([text_turn("ok")], sessions=a)
    _chat([text_turn("ok")], token=make_token(SUB_B), members=(SUB_A, SUB_B), sessions=b)
    assert a.calls[0][1] != b.calls[0][1]


def test_identity_is_not_taken_from_the_body() -> None:
    result, _ = _chat([], chat_request(actorId="x", sub=SUB_B))
    assert result.status == 400


def test_a_number_only_memory_knows_cannot_appear_in_a_reply() -> None:
    """Memory is context only. A recalled figure is not an allowed source of a number."""
    result, _ = _chat(
        [text_turn("Last time we found a cycle of 77 seconds."), text_turn("It was 77.")]
    )
    assert result.status == 200 and result.category == "UNGROUNDED_NUMBER"
    assert "77" not in result.body["reply"]


def test_idempotent_replay_returns_the_same_result_without_running_the_model() -> None:
    cache = IdempotencyCache()
    deps, model = make_deps(helper_api(), [text_turn("A junction is where edges meet.")])
    first = run_helper_chat(chat_request(), TOKEN_A, CORRELATION_ID, deps, cache)
    second = run_helper_chat(chat_request(), TOKEN_A, CORRELATION_ID, deps, cache)
    assert first.status == second.status == 200
    assert first.body == second.body
    assert len(model.requests) == 1


def test_same_idempotency_key_with_another_message_conflicts() -> None:
    cache = IdempotencyCache()
    deps, _ = make_deps(helper_api(), [text_turn("A junction is where edges meet.")])
    run_helper_chat(chat_request(), TOKEN_A, CORRELATION_ID, deps, cache)
    other = run_helper_chat(
        chat_request(message="Something else"), TOKEN_A, CORRELATION_ID, deps, cache
    )
    assert other.status == 409
    assert other.body["code"] == "IDEMPOTENCY_CONFLICT"


def test_logs_never_hold_the_prompt_or_the_reply(caplog: pytest.LogCaptureFixture) -> None:
    from simtj_planning_agent.logging import set_strict

    set_strict(True)
    try:
        with caplog.at_level("INFO", logger="simtj.planning"):
            result, _ = _chat([text_turn("A junction is where edges meet.")])
    finally:
        set_strict(False)
    assert result.status == 200
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert "helper.chat.ok" in logged
    assert "What is this road segment" not in logged
    assert "A junction is where" not in logged
    assert PROJECT_ID in logged and AREA_ID not in logged
