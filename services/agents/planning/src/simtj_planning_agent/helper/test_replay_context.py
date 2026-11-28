"""AI Helper replay context (DC-52): ``runId`` and ``context.playback`` in the model's map context,
the run scope of the scenario tools, and the numeric guard on the user's own context numbers.
The model is a SYNTHETIC scripted model and the API is the Fixture_Api FAKE.
"""

import json
import re
from typing import Any, Final

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.helper.chat import HelperResult, IdempotencyCache, run_helper_chat
from simtj_planning_agent.helper.prompts import format_sim_time, load_system_prompt
from simtj_planning_agent.helper.safe_replies import UNVERIFIED_NUMBER_REPLIES
from simtj_planning_agent.testing.fixture_api import FixtureApi
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    SUB_A,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scenario_world import (
    HEAD_VERSION,
    RUNNING_RUN_ID,
    failed_run,
    running_run,
)
from simtj_planning_agent.testing.scenario_world import SCENARIO_ID as _SCENARIO_ID
from simtj_planning_agent.testing.scripted_model import ScriptedModel, text_turn, tool_turn

TOKEN = make_token(SUB_A)
BASE_RUN: Final = "run-fixture-zona-rio-base"
PLAYBACK: Final[dict[str, Any]] = {
    "mode": "REPLAY",
    "view": "3D",
    "simTimeSeconds": 755.6,
    "durationSeconds": 3600,
    "playbackRate": 2,
    "paused": True,
    "layers": ["congestion", "signals"],
    "followedVehicleId": "veh.17",
}


def _chat(
    turns: list[dict[str, Any]],
    *,
    api: FixtureApi | None = None,
    cache: IdempotencyCache | None = None,
    playback: dict[str, Any] | None = PLAYBACK,
    run_id: str | None = BASE_RUN,
    **request: Any,
) -> tuple[HelperResult, ScriptedModel, FixtureApi]:
    world = api or helper_api()
    deps, model = make_deps(world, turns)
    context = {
        "activeTool": "SELECT",
        "selectedEdgeIds": [],
        "selectedJunctionIds": [],
        "selectedTransitRouteIds": [],
    }
    if playback is not None:
        context["playback"] = playback
    body = chat_request(
        scenarioId=_SCENARIO_ID,
        scenarioVersionId=HEAD_VERSION,
        runId=run_id,
        context=context,
        **request,
    )
    for key in [k for k, v in body.items() if v is None]:
        body.pop(key)
    return run_helper_chat(body, TOKEN, CORRELATION_ID, deps, cache), model, world


def _payloads(model: ScriptedModel) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for message in model.requests[-1]["messages"]:
        for block in message["content"]:
            for item in block.get("toolResult", {}).get("content", []):
                text = item["text"]
                out.append(json.loads(text[text.index(">") + 1 : text.rindex("</simtj-data")]))
    return out


def _map_context_block(model: ScriptedModel) -> tuple[str, dict[str, Any]]:
    text = model.requests[0]["messages"][0]["content"][0]["text"]
    match = re.search(
        r'(<simtj-data source="map_context" nonce="[^"]+">)(.*?)(</simtj-data)', text, re.S
    )
    assert match is not None, text
    return match.group(1), json.loads(match.group(2))


def test_map_context_carries_run_and_playback_inside_the_nonce_block() -> None:
    result, model, _ = _chat([text_turn("You are in a replay.")])
    assert result.status == 200
    opening, context = _map_context_block(model)
    assert "nonce=" in opening  # still data, wrapped; not guarded content
    assert context["runId"] == BASE_RUN
    assert context["playback"] == {**PLAYBACK, "simTime": "00:12:35"}
    first_blocks = model.requests[0]["messages"][0]["content"]
    assert "guardContent" not in first_blocks[0]
    assert "guardContent" in first_blocks[-1]  # only the question is guarded


def test_a_request_without_playback_shows_null_run_and_playback() -> None:
    result, model, _ = _chat([text_turn("Hello.")], playback=None, run_id=None)
    assert result.status == 200
    _, context = _map_context_block(model)
    assert context["runId"] is None and context["playback"] is None


def test_followed_vehicle_is_omitted_when_absent() -> None:
    plain = {k: v for k, v in PLAYBACK.items() if k != "followedVehicleId"}
    _, model, _ = _chat([text_turn("Ok.")], playback=plain)
    _, context = _map_context_block(model)
    assert "followedVehicleId" not in context["playback"]


def test_numbers_from_the_request_context_pass_the_numeric_guard() -> None:
    reply = (
        "You are 3D replaying a 3600 second run at 00:12:35, minute 12 and 35 seconds, "
        "at speed 2 with the congestion layer on, following veh.17. It is simulated."
    )
    result, _, _ = _chat([text_turn(reply)])
    assert result.status == 200 and result.category is None
    assert result.body["reply"] == reply


def test_a_now_count_the_model_invents_is_blocked_by_the_numeric_guard() -> None:
    invented = "At 00:12:35 there are 47 vehicles stopped."
    result, _, _ = _chat([text_turn(invented), text_turn(invented)])
    assert result.status == 200
    assert result.body["reply"] == UNVERIFIED_NUMBER_REPLIES["en-US"]
    assert result.body["citations"] == []


def test_get_run_results_defaults_to_the_open_run() -> None:
    api = helper_api()
    api.world.extra_runs.append(running_run())  # newer than the baseline; not the open run
    result, model, _ = _chat([tool_turn("get_run_results", "t1"), text_turn("Simulated.")], api=api)
    (payload,) = _payloads(model)
    assert payload["runId"] == BASE_RUN and payload["status"] == "SUCCEEDED"
    assert result.status == 200
    assert {c["runId"] for c in result.body["citations"] if c["type"] == "run"} == {BASE_RUN}


def test_an_open_run_that_is_not_succeeded_has_no_results_even_if_an_older_one_has() -> None:
    api = helper_api()
    api.world.extra_runs.append(running_run())
    result, model, _ = _chat(
        [tool_turn("get_run_results", "t1"), text_turn("Its results are not final yet.")],
        api=api,
        run_id=RUNNING_RUN_ID,
        playback={**PLAYBACK, "mode": "LIVE"},
    )
    (payload,) = _payloads(model)
    assert payload == {
        "available": False,
        "reason": "RUN_NOT_SUCCEEDED",
        "runId": RUNNING_RUN_ID,
        "status": "RUNNING",
    }
    assert result.status == 200
    assert not [c for c in result.body["citations"] if c["type"] == "metric"]


def test_list_runs_marks_the_open_run_current_with_results_final() -> None:
    api = helper_api()
    api.world.extra_runs.append(running_run())
    _, model, _ = _chat(
        [tool_turn("list_runs", "t1"), text_turn("Two runs.")], api=api, run_id=RUNNING_RUN_ID
    )
    (payload,) = _payloads(model)
    assert payload["currentRunId"] == RUNNING_RUN_ID
    current = [r for r in payload["runs"] if r.get("current")]
    assert [(r["runId"], r["resultsFinal"]) for r in current] == [(RUNNING_RUN_ID, False)]
    other = next(r for r in payload["runs"] if r["runId"] == BASE_RUN)
    assert "current" not in other


def test_a_run_outside_the_bound_scenario_is_not_validated() -> None:
    api = helper_api()
    foreign = {**failed_run(), "runId": "run-other-scenario", "scenarioId": "scn-other"}
    api.world.extra_runs.append(foreign)
    result, model, _ = _chat(
        [
            tool_turn("list_runs", "t1"),
            tool_turn("get_run_results", "t2"),
            text_turn("That run could not be found for this scenario."),
        ],
        api=api,
        run_id="run-other-scenario",
    )
    listing, results = _payloads(model)
    assert listing["currentRunId"] is None
    assert listing["currentRun"] == {"available": False, "reason": "NOT_IN_SCENARIO"}
    assert all(r["runId"] != "run-other-scenario" for r in listing["runs"])
    assert results == {"error": {"code": "NOT_FOUND"}}
    assert result.status == 200 and result.body["citations"][0]["type"] == "run"


def test_an_explicit_run_id_still_overrides_the_open_run() -> None:
    api = helper_api()
    api.world.extra_runs.append(running_run())
    _, model, _ = _chat(
        [tool_turn("get_run_results", "t1", {"runId": BASE_RUN}), text_turn("Simulated.")],
        api=api,
        run_id=RUNNING_RUN_ID,
    )
    (payload,) = _payloads(model)
    assert payload["runId"] == BASE_RUN


def test_a_run_id_without_a_scenario_is_a_validation_error() -> None:
    deps, _ = make_deps(helper_api(), [])
    body = chat_request(runId=BASE_RUN)
    result = run_helper_chat(body, TOKEN, CORRELATION_ID, deps)
    assert result.status == 400 and result.body["code"] == "VALIDATION_ERROR"


def test_the_same_idempotency_key_with_another_run_is_a_conflict() -> None:
    cache = IdempotencyCache()
    first, _, api = _chat([text_turn("Hello.")], cache=cache)
    assert first.status == 200
    second, _, _ = _chat([text_turn("Hello.")], cache=cache, api=api, run_id=RUNNING_RUN_ID)
    assert second.status == 409


def test_system_prompt_states_the_replay_rules() -> None:
    prompt = load_system_prompt()
    for needle in (
        "## Replay context",
        "no time series",
        "never invent or estimate",
        "observed traffic",
        "Free-flowing, Moderate, Heavy, Congested",
        "not final yet",
        "whole-run",
    ):
        assert needle in prompt, needle


@given(st.floats(min_value=0, max_value=7200, allow_nan=False))
def test_property_sim_time_formats_as_hh_mm_ss(seconds: float) -> None:
    """Property: hh:mm:ss parses back to the whole seconds of the input, in range."""
    text = format_sim_time(seconds)
    match = re.fullmatch(r"(\d{2}):([0-5]\d):([0-5]\d)", text)
    assert match is not None
    hours, minutes, secs = (int(g) for g in match.groups())
    assert hours * 3600 + minutes * 60 + secs == int(seconds)
