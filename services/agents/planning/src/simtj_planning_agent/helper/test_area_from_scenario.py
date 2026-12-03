"""AI Helper network tools when the request names a scenario but no study area.

The replay and comparison pages send ``networkRevisionId``, ``scenarioId`` (and the version and
run) but no ``areaId``. The network tools then take the study area from the bound Scenario
document instead of answering ``NO_NETWORK_REVISION``. The model is a SYNTHETIC scripted model
and the API is the Fixture_Api FAKE serving the Zona Río fixture.
"""

import json
from typing import Any, Final

from hypothesis import given, settings
from hypothesis import strategies as st

from simtj_planning_agent.helper.chat import HelperResult, run_helper_chat
from simtj_planning_agent.testing.fakes import AREA_ID, NETWORK_REVISION_ID, PROJECT_ID
from simtj_planning_agent.testing.fixture_api import FixtureApi
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    EDGE_ID,
    SIGNALIZED_JUNCTION,
    SUB_A,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scenario_world import HEAD_VERSION, SCENARIO_ID
from simtj_planning_agent.testing.scripted_model import ScriptedModel, text_turn, tool_turn

TOKEN: Final = make_token(SUB_A)
BASE_RUN: Final = "run-fixture-zona-rio-base"
SCENARIO_PATH: Final = f"/v1/projects/{PROJECT_ID}/scenarios/{SCENARIO_ID}"
AREA_PATH: Final = f"/v1/projects/{PROJECT_ID}/areas/{AREA_ID}"
NO_NETWORK: Final = {"available": False, "reason": "NO_NETWORK_REVISION"}
NOT_FOUND: Final = {"error": {"code": "NOT_FOUND"}}
FOCUS: Final = {
    "center": [-117.0280101, 32.5262971],
    "zoom": 17.24,
    "bounds": [-117.03, 32.5245, -117.026, 32.528],
    "bearing": 10,
    "pitch": 30,
}
NETWORK_TURNS: Final = (
    ("get_network_facts", {"edgeIds": [EDGE_ID]}),
    ("get_focus_area", {}),
    ("get_signal_programs", {"junctionIds": [SIGNALIZED_JUNCTION]}),
)


def _replay_request(
    *, area: bool = False, scenario: bool = True, revision: bool = True
) -> dict[str, Any]:
    """A replay-page request: revision, scenario, version and run, and no ``areaId``."""
    body = chat_request(
        message="What recommendation do you have to improve traffic here?",
        context={
            "activeTool": "SELECT",
            "selectedEdgeIds": [],
            "selectedJunctionIds": [SIGNALIZED_JUNCTION],
            "selectedTransitRouteIds": [],
            "focus": FOCUS,
        },
    )
    if not area:
        body.pop("areaId")
    if not revision:  # the contract needs a revision with a selection or a focus
        body.pop("networkRevisionId")
        body["context"]["selectedJunctionIds"] = []
        body["context"].pop("focus")
    if scenario:
        body.update(scenarioId=SCENARIO_ID, scenarioVersionId=HEAD_VERSION, runId=BASE_RUN)
    return body


def _chat(
    body: dict[str, Any], api: FixtureApi | None = None, reply: str = "Here is what I found."
) -> tuple[HelperResult, ScriptedModel, FixtureApi]:
    world = api or helper_api()
    turns = [tool_turn(name, f"t{i}", args) for i, (name, args) in enumerate(NETWORK_TURNS)]
    deps, model = make_deps(world, [*turns, text_turn(reply)])
    return run_helper_chat(body, TOKEN, CORRELATION_ID, deps), model, world


def _payloads(model: ScriptedModel) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for message in model.requests[-1]["messages"]:
        for block in message["content"]:
            if "toolResult" in block:
                for item in block["toolResult"]["content"]:
                    text = item["text"]
                    out.append(json.loads(text[text.index(">") + 1 : text.rindex("</simtj-data")]))
    return out


def _reads(api: FixtureApi, path: str) -> int:
    return sum(1 for r in api.requests if r.url.path == path)


# ---------------------------------------------------------------------------- happy path
def test_replay_request_without_area_gets_network_data_from_the_scenario_area() -> None:
    result, model, api = _chat(_replay_request())
    assert result.status == 200
    facts, focus, signals = _payloads(model)
    assert facts["networkRevisionId"] == NETWORK_REVISION_ID
    assert [e["edgeId"] for e in facts["edges"]] == [EDGE_ID]
    assert focus["networkRevisionId"] == NETWORK_REVISION_ID
    assert focus["roadSegmentsInArea"] > 0
    assert NO_NETWORK not in (facts, focus, signals)
    assert "error" not in signals
    edge_citations = [c for c in result.body["citations"] if c["type"] == "edge"]
    assert {
        "type": "edge",
        "edgeId": EDGE_ID,
        "networkRevisionId": NETWORK_REVISION_ID,
        "source": "NETWORK_REVISION",
    } in edge_citations
    # One scenario read and one study-area read for the whole turn, three network tools.
    assert _reads(api, SCENARIO_PATH) == 1
    assert _reads(api, AREA_PATH) == 1


def test_request_with_area_does_not_read_the_scenario_for_the_roads() -> None:
    _, model, api = _chat(_replay_request(area=True))
    assert NO_NETWORK not in _payloads(model)
    assert _reads(api, SCENARIO_PATH) == 0


# ---------------------------------------------------------------------------- missing data
def test_revision_without_area_or_scenario_is_still_no_network_revision() -> None:
    _, model, api = _chat(_replay_request(scenario=False))
    facts, focus, signals = _payloads(model)
    assert facts == focus == signals == NO_NETWORK
    assert _reads(api, SCENARIO_PATH) == 0
    assert _reads(api, AREA_PATH) == 0


def test_scenario_without_revision_is_still_no_network_revision() -> None:
    result, model, api = _chat(_replay_request(revision=False))
    assert result.status == 200
    assert _payloads(model) == [NO_NETWORK, NO_NETWORK, NO_NETWORK]
    assert _reads(api, AREA_PATH) == 0


# ---------------------------------------------------------------------------- invalid scope
def test_a_failed_scenario_read_is_a_tool_error_read_once_per_turn() -> None:
    api = helper_api()
    api.world.fail["scenario"] = 404
    _, model, _ = _chat(_replay_request(), api)
    assert _payloads(model) == [NOT_FOUND, NOT_FOUND, NOT_FOUND]
    assert _reads(api, SCENARIO_PATH) == 1
    assert _reads(api, AREA_PATH) == 0


def test_a_scenario_area_that_does_not_resolve_is_a_tool_error() -> None:
    api = helper_api()
    api.world.tamper["scenario"] = {"areaId": "area-not-in-project"}
    _, model, _ = _chat(_replay_request(), api)
    assert _payloads(model) == [NOT_FOUND, NOT_FOUND, NOT_FOUND]
    assert _reads(api, SCENARIO_PATH) == 1


def test_an_area_rebuilt_on_another_revision_is_a_tool_error_not_data() -> None:
    body = _replay_request()
    body["networkRevisionId"] = "net-fixture-zona-rio-v0"  # the run's revision, not the area's
    result, model, api = _chat(body)
    assert result.status == 200
    assert _payloads(model) == [NOT_FOUND, NOT_FOUND, NOT_FOUND]
    assert _reads(api, SCENARIO_PATH) == 1
    assert _reads(api, AREA_PATH) == 1


def test_request_area_and_another_scenario_area_keep_the_existing_scope_check() -> None:
    api = helper_api()
    api.world.tamper["scenario"] = {"areaId": "area-other"}
    deps, model = make_deps(
        api,
        [
            tool_turn("get_network_facts", "t1", {"edgeIds": [EDGE_ID]}),
            tool_turn("get_scenario", "t2", {}),
            text_turn("Here is what I found."),
        ],
    )
    run_helper_chat(_replay_request(area=True), TOKEN, CORRELATION_ID, deps)
    facts, scenario = _payloads(model)
    assert facts["networkRevisionId"] == NETWORK_REVISION_ID  # roads of the request's area
    assert scenario == NOT_FOUND  # the scenario is not in the request's study area


# ---------------------------------------------------------------------------- property
@settings(max_examples=100, deadline=None)
@given(
    area=st.booleans(),
    scenario=st.booleans(),
    revision=st.booleans(),
    scenario_fails=st.booleans(),
)
def test_property_network_tools_resolve_the_area_from_request_or_scenario(
    area: bool, scenario: bool, revision: bool, scenario_fails: bool
) -> None:
    """FOR ALL combinations of areaId, scenarioId, networkRevisionId and a failing scenario read:
    the network tools answer with data exactly when a revision is bound and an area resolves (from
    the request, else the scenario); a failing scenario read they depend on is a tool error; any
    other case is NO_NETWORK_REVISION. The scenario is read at most once per turn.
    """
    api = helper_api()
    if scenario_fails:
        api.world.fail["scenario"] = 404
    result, model, _ = _chat(_replay_request(area=area, scenario=scenario, revision=revision), api)
    assert result.status == 200
    payloads = _payloads(model)
    if revision and (area or (scenario and not scenario_fails)):
        assert all(p["networkRevisionId"] == NETWORK_REVISION_ID for p in payloads)
    elif revision and scenario and scenario_fails:
        assert payloads == [NOT_FOUND] * 3
    else:
        assert payloads == [NO_NETWORK] * 3
    assert _reads(api, SCENARIO_PATH) <= 1
