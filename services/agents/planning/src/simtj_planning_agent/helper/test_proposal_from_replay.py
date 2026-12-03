"""``propose_scenario_edit`` on the replay and comparison pages (no ``areaId`` on the wire).

Those pages send ``scenarioId``, ``scenarioVersionId`` (the run's version), ``networkRevisionId``
and ``runId``, but no study area. The proposal tool is registered for a caller with
``proposal.request`` when the scenario, version and revision are present; the study area comes
from the request or, failing that, from the bound scenario (the memoized scope-checked read of
``ScenarioReads.bound_area_id``). The model is a SYNTHETIC scripted model and the API is the
Fixture_Api FAKE serving the Zona Río fixture.
"""

from typing import Any, Final

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from simtj_planning_agent.helper.chat import HelperResult, run_helper_chat
from simtj_planning_agent.helper.proposal import PROPOSE_TOOL_NAME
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

SCENARIO_ADMIN: Final = "simtj-scenario-admin"
RUNNER: Final = "simtj-scenario-runner"  # helper.use, no proposal.request
BASE_RUN: Final = "run-fixture-zona-rio-base"
SCENARIO_PATH: Final = f"/v1/projects/{PROJECT_ID}/scenarios/{SCENARIO_ID}"
AREA_PATH: Final = f"/v1/projects/{PROJECT_ID}/areas/{AREA_ID}"
NO_NETWORK: Final = {"available": False, "reason": "NO_NETWORK_REVISION"}
NOT_FOUND: Final = {"error": {"code": "NOT_FOUND"}}
CLEAN: Final = "The draft is ready for review. Nothing is applied or simulated."
SET_GREEN: Final = {
    "type": "SET_SIGNAL_PHASE",
    "junctionId": SIGNALIZED_JUNCTION,
    "phaseId": "phase-0",
    "durationSeconds": 45,
}
REVERSE: Final = {"type": "REVERSE_DIRECTION", "edgeId": EDGE_ID}
HEADWAY: Final = {
    "type": "UPSERT_TRANSIT_ROUTE",
    "routeId": "route-synth-1",
    "mode": "BUS",
    "stopIds": ["stop-synth-1", "stop-synth-2"],
    "headwayMinutes": 9,
}


def _request(*, area: bool = False, version: bool = True, revision: bool = True) -> dict[str, Any]:
    """A replay-page request: scenario, version, revision and run, and no ``areaId``."""
    body = chat_request(
        message="Please give the main approach of this signal 45 seconds of green",
        context={
            "activeTool": "SELECT",
            "selectedEdgeIds": [],
            "selectedJunctionIds": [SIGNALIZED_JUNCTION],
            "selectedTransitRouteIds": [],
        },
        scenarioId=SCENARIO_ID,
        scenarioVersionId=HEAD_VERSION,
        runId=BASE_RUN,
    )
    if not area:
        body.pop("areaId")
    if not version:
        body.pop("scenarioVersionId")
    if not revision:  # the contract needs a revision with a selection
        body.pop("networkRevisionId")
        body["context"]["selectedJunctionIds"] = []
    return body


def _propose(operations: list[dict[str, Any]]) -> dict[str, Any]:
    return tool_turn(
        PROPOSE_TOOL_NAME, "tp", {"operations": operations, "rationale": "As the user asked."}
    )


def _run(
    body: dict[str, Any],
    turns: list[dict[str, Any]],
    *,
    role: str | None = SCENARIO_ADMIN,
    api: FixtureApi | None = None,
) -> tuple[HelperResult, ScriptedModel, FixtureApi]:
    world = api if api is not None else helper_api()
    deps, model = make_deps(world, turns)
    return run_helper_chat(body, make_token(SUB_A, role), CORRELATION_ID, deps), model, world


def _tool_names(model: ScriptedModel) -> list[str]:
    return [t.get("toolSpec", t)["name"] for t in model.requests[0]["tool_specs"]]


def _framing(model: ScriptedModel) -> str:
    text: str = model.requests[0]["messages"][0]["content"][0]["text"]
    return text


def _drafts(result: HelperResult) -> list[dict[str, Any]]:
    return [a for a in result.body["uiActions"] if a["type"] == "proposeScenarioEdit"]


def _tool_result(model: ScriptedModel) -> str:
    """The text of the propose_scenario_edit result the model saw (the last tool result)."""
    texts = [
        item["text"]
        for message in model.requests[-1]["messages"]
        for block in message["content"]
        if "toolResult" in block
        for item in block["toolResult"]["content"]
    ]
    return texts[-1]


def _reads(api: FixtureApi, path: str) -> int:
    return sum(1 for r in api.requests if r.url.path == path)


# ---------------------------------------------------------------------------- happy path
def test_replay_request_without_area_registers_the_tool_and_returns_a_draft() -> None:
    result, model, api = _run(_request(), [_propose([SET_GREEN]), text_turn(CLEAN)])
    assert result.status == 200 and result.category is None, result.body
    assert PROPOSE_TOOL_NAME in _tool_names(model)
    assert "Edit proposals: AVAILABLE." in _framing(model)
    [draft] = _drafts(result)
    assert draft["operations"][0]["junctionId"] == SIGNALIZED_JUNCTION
    assert draft["operations"][0]["durationSeconds"] == 45
    # Fixture program 39 + 6 + 39 + 6: phase-0 goes 39 -> 45, the cycle 90 -> 96.
    changes = {(c["field"], c["before"], c["after"]) for c in draft["computedChange"]}
    assert changes == {("phaseDurationSeconds", 39, 45), ("cycleSeconds", 90, 96)}
    assert {
        "type": "trafficSignal",
        "signalId": SIGNALIZED_JUNCTION,
        "networkRevisionId": NETWORK_REVISION_ID,
        "source": "NETWORK_REVISION",
    } in result.body["citations"]
    # The area came from the one scenario read of the turn (also used for the demand revision).
    assert _reads(api, SCENARIO_PATH) == 1
    assert _reads(api, AREA_PATH) == 1
    assert {r.method for r in api.requests} <= {"GET"}


def test_replay_draft_equals_the_editor_draft_for_the_same_scope() -> None:
    """Same scenario, version and revision: taking the area from the scenario changes nothing."""
    turns = [_propose([SET_GREEN, REVERSE]), text_turn(CLEAN)]
    replay, _, _ = _run(_request(), list(turns))
    editor, _, editor_api = _run(_request(area=True), list(turns))
    assert _drafts(replay) == _drafts(editor) != []
    assert replay.body["citations"] == editor.body["citations"]
    assert _reads(editor_api, SCENARIO_PATH) == 1  # demand revision only, as before


# ---------------------------------------------------------------------------- gate unchanged
@pytest.mark.parametrize("role", [RUNNER, "simtj-player"])
def test_without_proposal_permission_the_mode_is_still_no_permission(role: str) -> None:
    result, model, _ = _run(
        _request(), [_propose([SET_GREEN]), text_turn("Your role cannot request edits.")], role=role
    )
    assert result.status == 200 and _drafts(result) == []
    assert PROPOSE_TOOL_NAME not in _tool_names(model)
    assert "Edit proposals: NO_PERMISSION." in _framing(model)


@pytest.mark.parametrize(("version", "revision"), [(False, True), (True, False), (False, False)])
def test_without_version_or_revision_the_mode_is_still_no_scope(
    version: bool, revision: bool
) -> None:
    body = _request(version=version, revision=revision)
    result, model, api = _run(body, [text_turn("Please open a scenario in the editor first.")])
    assert result.status == 200 and _drafts(result) == []
    assert PROPOSE_TOOL_NAME not in _tool_names(model)
    assert "Edit proposals: NO_SCOPE." in _framing(model)
    assert _reads(api, SCENARIO_PATH) == 0  # deciding the mode reads nothing


# ---------------------------------------------------------------------------- area does not resolve
def test_a_failed_scenario_read_is_a_tool_error_and_no_draft() -> None:
    api = helper_api()
    api.world.fail["scenario"] = 404
    result, model, _ = _run(
        _request(), [_propose([SET_GREEN]), text_turn("I could not read the scenario.")], api=api
    )
    assert result.status == 200 and _drafts(result) == []
    assert NOT_FOUND["error"]["code"] in _tool_result(model)
    assert _reads(api, SCENARIO_PATH) == 1
    assert _reads(api, AREA_PATH) == 0


def test_a_scenario_area_outside_the_project_is_a_tool_error_and_no_draft() -> None:
    api = helper_api()
    api.world.tamper["scenario"] = {"areaId": "area-not-in-project"}
    result, model, _ = _run(
        _request(), [_propose([SET_GREEN]), text_turn("I could not read the network.")], api=api
    )
    assert result.status == 200 and _drafts(result) == []
    assert NOT_FOUND["error"]["code"] in _tool_result(model)
    assert _reads(api, SCENARIO_PATH) == 1


def test_a_revision_the_scenario_area_does_not_carry_gives_no_draft() -> None:
    body = _request()
    body["networkRevisionId"] = "net-fixture-zona-rio-v0"
    result, model, _ = _run(body, [_propose([SET_GREEN]), text_turn("No draft.")])
    assert result.status == 200 and _drafts(result) == []
    assert NOT_FOUND["error"]["code"] in _tool_result(model)


# ---------------------------------------------------------------------------- properties
@settings(max_examples=100, deadline=None)
@given(
    role=st.sampled_from([SCENARIO_ADMIN, "simtj-admin", RUNNER, "simtj-player"]),
    area=st.booleans(),
    version=st.booleans(),
    revision=st.booleans(),
    scenario_fails=st.booleans(),
)
def test_property_proposal_gate_takes_the_area_from_request_or_scenario(
    role: str, area: bool, version: bool, revision: bool, scenario_fails: bool
) -> None:
    """FOR ALL roles and combinations of areaId, scenarioVersionId, networkRevisionId and a failing
    scenario read: the mode is NO_PERMISSION without ``proposal.request``, else AVAILABLE exactly
    when the version and the revision are present (``areaId`` is not needed), else NO_SCOPE; the
    tool is registered exactly when AVAILABLE; a draft comes back exactly when AVAILABLE and the
    study area resolves (from the request, else a readable scenario); the scenario is read at most
    once per turn and nothing is written.
    """
    api = helper_api()
    if scenario_fails:
        api.world.fail["scenario"] = 404
    can_request = role in (SCENARIO_ADMIN, "simtj-admin")
    mode = (
        "NO_PERMISSION"
        if not can_request
        else ("AVAILABLE" if version and revision else "NO_SCOPE")
    )
    turns = [*([_propose([SET_GREEN])] if mode == "AVAILABLE" else []), text_turn(CLEAN)]
    body = _request(area=area, version=version, revision=revision)
    result, model, _ = _run(body, turns, role=role, api=api)

    assert result.status == 200, result.body
    assert f"Edit proposals: {mode}." in _framing(model)
    assert (PROPOSE_TOOL_NAME in _tool_names(model)) is (mode == "AVAILABLE")
    # With an areaId the roads need no scenario, but the draft's synthetic-demand assumption
    # reads the scenario version (through the scenario), so a failing scenario read is no draft.
    expect_draft = mode == "AVAILABLE" and not scenario_fails
    assert (len(_drafts(result)) == 1) is expect_draft
    assert _reads(api, SCENARIO_PATH) <= 1
    assert {r.method for r in api.requests} <= {"GET"}


@settings(max_examples=100, deadline=None)
@given(
    operations=st.lists(
        st.sampled_from(["signal", "reverse", "headway"]), min_size=1, max_size=3, unique=True
    )
)
def test_property_replay_draft_equals_editor_draft(operations: list[str]) -> None:
    """FOR ALL valid drafts of the fixture: the draft (operations, computedChange, assumptions)
    and the citations of a replay request (area from the bound scenario) equal those of the
    editor request with the same scenario, version and revision (area from the request).
    """
    by_name = {"signal": SET_GREEN, "reverse": REVERSE, "headway": HEADWAY}
    ops = [by_name[name] for name in operations]
    replay, _, _ = _run(_request(), [_propose(ops), text_turn(CLEAN)])
    editor, _, _ = _run(_request(area=True), [_propose(ops), text_turn(CLEAN)])
    assert len(_drafts(replay)) == 1
    assert _drafts(replay) == _drafts(editor)
    assert replay.body["citations"] == editor.body["citations"]
