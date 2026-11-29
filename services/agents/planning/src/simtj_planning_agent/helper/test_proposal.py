"""Helper proposals (Requirement 17, task 16): ``propose_scenario_edit`` and the draft it returns.

SYNTHETIC scripted model and the Fixture_Api FAKE: the code around the model runs for real
(tools, reference resolution, Computed_Change, numeric guard, response parse); the model's words
are authored. Nothing here says anything about live model behavior.

Requirement coverage: 17.1 to 17.8 (tool, roles, scope, operations, one draft, guard checks,
unresolved references, direction only), 17.20 to 17.24 (grounding), 17.51 (failure leaves no card),
17.65 (tool cap 8).
"""

import json
import logging
import re
from typing import Any, Final

import pytest
from simtj_contracts import authorize, parse_contract

from simtj_planning_agent.guard.wording import CausalWordingList
from simtj_planning_agent.helper.chat import (
    MAX_HELPER_TOOL_CALLS,
    HelperResult,
    IdempotencyCache,
    run_helper_chat,
)
from simtj_planning_agent.helper.prompts import PROMPT_VERSION, load_system_prompt
from simtj_planning_agent.helper.proposal import (
    PROPOSE_TOOL_NAME,
    REJECTION_CODES,
    predicted_quantity_tokens,
)
from simtj_planning_agent.helper.safe_replies import UNVERIFIED_NUMBER_REPLIES
from simtj_planning_agent.helper.tools import TOOL_NAMES, TOOL_SET_VERSION, TOOL_SPECS
from simtj_planning_agent.testing.fixture_api import FixtureApi
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    EDGE_ID,
    EDGE_ID_2,
    SIGNALIZED_JUNCTION,
    SUB_A,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scripted_model import (
    ScriptedModel,
    guardrail_turn,
    text_turn,
    tool_turn,
)

ADMIN: Final = "simtj-admin"
SCENARIO_ADMIN: Final = "simtj-scenario-admin"
SCOPE: Final = {"scenarioId": "scn-zona-rio-a", "scenarioVersionId": "v000002"}
SYNTHETIC_DEMAND: Final = "Demand is synthetic, not observed. (demand-fixture-zona-rio-v1)"
SET_GREEN = {
    "type": "SET_SIGNAL_PHASE",
    "junctionId": SIGNALIZED_JUNCTION,
    "phaseId": "phase-0",
    "durationSeconds": 100,
}
REVERSE = {"type": "REVERSE_DIRECTION", "edgeId": EDGE_ID}
HEADWAY = {
    "type": "UPSERT_TRANSIT_ROUTE",
    "routeId": "route-synth-1",
    "mode": "BUS",
    "stopIds": ["stop-synth-1", "stop-synth-2"],
    "headwayMinutes": 8,
}
_TOOL_TEXT = re.compile(r"<simtj-data[^>]*>(.*)</simtj-data[^>]*>", re.S)


def request(message: str, *, scope: bool = True, **extra: Any) -> dict[str, Any]:
    context = {
        "activeTool": "SELECT",
        "selectedEdgeIds": [],
        "selectedJunctionIds": [],
        "selectedTransitRouteIds": [],
        "selectedSignalIds": [SIGNALIZED_JUNCTION],
    }
    return chat_request(message=message, context=context, **(SCOPE if scope else {}), **extra)


def propose(
    operations: list[dict[str, Any]], rationale: str = "As requested.", **extra: Any
) -> dict[str, Any]:
    return tool_turn(
        PROPOSE_TOOL_NAME, "tp", {"operations": operations, "rationale": rationale, **extra}
    )


def run(
    turns: list[dict[str, Any]],
    req: dict[str, Any],
    *,
    role: str | None = SCENARIO_ADMIN,
    api: FixtureApi | None = None,
    cache: IdempotencyCache | None = None,
) -> tuple[HelperResult, ScriptedModel, FixtureApi]:
    fixture = api if api is not None else helper_api()
    deps, model = make_deps(fixture, turns)
    result = run_helper_chat(req, make_token(SUB_A, role), CORRELATION_ID, deps, cache)
    return result, model, fixture


def tool_results(model: ScriptedModel, name: str = PROPOSE_TOOL_NAME) -> list[dict[str, Any]]:
    """The parsed ``propose_scenario_edit`` results the model was sent, in order."""
    last = model.requests[-1]["messages"]
    out: list[dict[str, Any]] = []
    for message in last:
        for block in message.get("content", []):
            if "toolResult" in block:
                for item in block["toolResult"]["content"]:
                    found = _TOOL_TEXT.search(item.get("text", ""))
                    if found and f'source="{name}"' in item["text"]:
                        out.append(json.loads(found.group(1)))
    return out


def proposals(result: HelperResult) -> list[dict[str, Any]]:
    return [a for a in result.body["uiActions"] if a["type"] == "proposeScenarioEdit"]


def tool_names(model: ScriptedModel) -> list[str]:
    return [
        t["toolSpec"]["name"] if "toolSpec" in t else t["name"]
        for t in model.requests[0]["tool_specs"]
    ]


# ------------------------------------------------------------------ happy paths (17.1, 17.4, 17.5)


def test_green_time_request_returns_a_draft_with_computed_change() -> None:
    result, model, api = run(
        [
            tool_turn("get_signal_programs", "t1", {}),
            propose([SET_GREEN], "A longer green phase, as the user asked."),
            text_turn(
                "I drafted it: the first green phase goes from 39 to 100 seconds and the cycle "
                "from 90 to 151 seconds. Review it on the card. Nothing is applied or simulated."
            ),
        ],
        request("I'd like to increase the time of green to 100s"),
    )
    assert result.status == 200 and result.category is None, result.body
    assert parse_contract("HelperAgentChatResponse", result.body).ok
    # The public contract rejects the internal action, so the Helper_API must replace it (17.11).
    assert not parse_contract("HelperChatResponse", result.body).ok
    [draft] = proposals(result)
    [op] = draft["operations"]
    assert op["type"] == "SET_SIGNAL_PHASE" and op["durationSeconds"] == 100
    assert re.fullmatch(r"op-[a-z]{12}", op["opId"])  # minted by the tool, never the model
    assert draft["computedChange"] == [
        {
            "opId": op["opId"],
            "field": "phaseDurationSeconds",
            "before": 39,
            "after": 100,
            "delta": 61,
        },
        {"opId": op["opId"], "field": "cycleSeconds", "before": 90, "after": 151, "delta": 61},
    ]
    assert SYNTHETIC_DEMAND in draft["assumptions"]  # 17.6, added by the tool
    assert "expectedDirection" not in draft  # 17.8: no expected improvement
    assert tool_results(model)[0]["ok"] is True
    # Read-only: every request to the API (and to the artifact bucket) was a GET (17.5).
    assert {r.method for r in api.requests} == {"GET"}
    assert {c["type"] for c in result.body["citations"]} == {"trafficSignal"}


def test_a_quantity_in_other_units_is_grounded_by_the_converted_operation() -> None:
    """17.24: "2 minutos" is the message, 120 is the operation parameter; both are quotable."""
    op = {**SET_GREEN, "durationSeconds": 120}
    result, _, _ = run(
        [
            propose([op], "Alargar el verde, como pidió el usuario."),
            text_turn("Dejé un borrador: la fase verde pasa de 39 a 120 segundos (2 minutos)."),
        ],
        request("pon el verde en 2 minutos", locale="es-MX"),
    )
    assert result.status == 200 and result.category is None, result.body
    [draft] = proposals(result)
    assert draft["operations"][0]["durationSeconds"] == 120
    assert (
        "La demanda es sintética, no observada. (demand-fixture-zona-rio-v1)"
        in draft["assumptions"]
    )


def test_a_headway_change_quotes_the_computed_difference_without_its_sign() -> None:
    result, _, _ = run(
        [
            propose([HEADWAY], "Shorter wait between buses, as requested."),
            text_turn("Draft: the headway of route-synth-1 goes from 12 to 8 minutes, 4 less."),
        ],
        request("Set the headway of route-synth-1 to 8 minutes"),
    )
    assert result.status == 200 and result.category is None, result.body
    [draft] = proposals(result)
    assert draft["computedChange"][0]["before"] == 12 and draft["computedChange"][0]["delta"] == -4
    assert [c["field"] for c in draft["computedChange"]] == ["headwayMinutes"]


def test_a_new_route_has_a_null_before() -> None:
    new_route = {**HEADWAY, "routeId": "route-new-1"}
    result, _, _ = run(
        [propose([new_route]), text_turn("Draft: a new route every 8 minutes.")],
        request("Create route-new-1 between the two stops every 8 minutes"),
    )
    [draft] = proposals(result)
    assert draft["computedChange"] == [
        {
            "opId": draft["operations"][0]["opId"],
            "field": "headwayMinutes",
            "before": None,
            "after": 8,
            "delta": None,
        }
    ]


def test_a_direction_change_has_no_computed_change() -> None:
    result, _, _ = run(
        [propose([REVERSE], "Reverse the road segment, as requested."), text_turn("Draft ready.")],
        request(f"Reverse the direction of road segment {EDGE_ID}"),
    )
    [draft] = proposals(result)
    assert "computedChange" not in draft and draft["operations"][0]["edgeId"] == EDGE_ID


def test_one_draft_per_turn_the_last_successful_call_wins() -> None:
    other = {"type": "REVERSE_DIRECTION", "edgeId": EDGE_ID_2}
    result, _, _ = run(
        [propose([REVERSE]), propose([other]), text_turn("Draft ready.")],
        request(f"Reverse {EDGE_ID} or {EDGE_ID_2}"),
    )
    [draft] = proposals(result)
    assert draft["operations"][0]["edgeId"] == EDGE_ID_2


def test_twenty_operations_are_the_most_a_draft_may_carry() -> None:
    edge_ids = [f["id"] for f in _edge_features()][:21]
    ops = [{"type": "REVERSE_DIRECTION", "edgeId": e} for e in edge_ids]
    result, model, _ = run(
        [propose(ops[:20]), text_turn("Draft ready.")], request("Reverse these road segments")
    )
    assert len(proposals(result)[0]["operations"]) == 20
    result, model, _ = run(
        [propose(ops), text_turn("I could not draft it.")], request("Reverse these road segments")
    )
    assert proposals(result) == []
    assert tool_results(model)[0]["rejections"][0]["code"] == "TOO_MANY_OPERATIONS"


def _edge_features() -> list[dict[str, Any]]:
    from simtj_contracts import load_json

    from simtj_planning_agent.testing.fixture_api import ZONA_RIO

    doc = load_json((ZONA_RIO / "reference/roads.geojson").read_bytes())
    return [f for f in doc["features"] if f["properties"]["kind"] == "edge"]


# ------------------------------------------------------------------ rejection codes (17.4, 17.7)


WORDING = CausalWordingList.load().parts["en-US"][0]
MESSAGE = "Please make the green phase of this signal longer than it is now"
REJECTIONS: Final = [
    pytest.param(
        [{**SET_GREEN, "durationSeconds": 999}],
        {},
        ("INVALID_OPERATION", "durationSeconds"),
        id="duration-out-of-range",
    ),
    pytest.param(
        [{"type": "DELETE_EDGE", "edgeId": EDGE_ID}],
        {},
        ("UNKNOWN_OPERATION_TYPE", None),
        id="unknown-operation-type",
    ),
    pytest.param([], {}, ("NO_OPERATIONS", "operations"), id="no-operations"),
    pytest.param(
        [{**SET_GREEN, "opId": "op-mine"}], {}, ("INVALID_OPERATION", "opId"), id="model-set-opid"
    ),
    pytest.param(
        [{**REVERSE, "color": "red"}], {}, ("INVALID_OPERATION", "unknown"), id="undeclared-field"
    ),
    pytest.param(
        [{"type": "SET_EDGE_DIRECTION", "edgeId": EDGE_ID, "direction": "SIDEWAYS"}],
        {},
        ("INVALID_OPERATION", "direction"),
        id="bad-direction",
    ),
    pytest.param([REVERSE, REVERSE], {}, ("DUPLICATE_TARGET", None), id="same-target-twice"),
    pytest.param(
        [REVERSE], {"rationale": WORDING}, ("CAUSAL_WORDING", "rationale"), id="causal-wording"
    ),
    pytest.param(
        [REVERSE],
        {"rationale": f"Because: {MESSAGE.lower()}."},
        ("NOTE_ECHO", "rationale"),
        id="echoes-the-user-message",
    ),
    pytest.param(
        [REVERSE],
        {"rationale": "This cuts the delay by 37 seconds."},
        ("UNGROUNDED_NUMBER", "rationale"),
        id="invented-number",
    ),
    pytest.param(
        [REVERSE],
        {"risks": [f"Mean delay of {EDGE_ID.lstrip('-')} seconds."]},
        ("PREDICTED_QUANTITY", "risks"),
        id="grounded-number-next-to-a-metric",
    ),
    pytest.param(
        [REVERSE],
        {"assumptions": [f"About {EDGE_ID.lstrip('-')} percent fewer cars."]},
        ("PREDICTED_QUANTITY", "assumptions"),
        id="percentage",
    ),
]


@pytest.mark.parametrize(("operations", "extra", "expected"), REJECTIONS)
def test_an_invalid_draft_is_rejected_with_a_stable_code_and_no_card(
    operations: list[dict[str, Any]], extra: dict[str, Any], expected: tuple[str, str | None]
) -> None:
    result, model, _ = run(
        [propose(operations, **extra), text_turn("I could not draft that edit.")],
        request(MESSAGE),
    )
    assert result.status == 200 and result.category is None, result.body
    assert proposals(result) == []
    [seen] = tool_results(model)
    assert seen["ok"] is False
    code, field = expected
    first = seen["rejections"][0]
    assert first["code"] == code and first["code"] in REJECTION_CODES
    if field is not None:
        assert first["field"] == field
    if code in ("INVALID_OPERATION", "UNKNOWN_OPERATION_TYPE", "DUPLICATE_TARGET"):
        assert re.fullmatch(r"op-[a-z]+", first["opId"])  # the offending operation is named


def test_missing_rationale_and_unknown_top_level_field_are_invalid_input() -> None:
    for args, field in (
        ({"operations": [REVERSE]}, "rationale"),
        ({"operations": [REVERSE], "rationale": "ok", "goal": "x"}, "unknown"),
        ({"operations": "not a list", "rationale": "ok"}, "operations"),
    ):
        result, model, _ = run(
            [tool_turn(PROPOSE_TOOL_NAME, "tp", args), text_turn("Could not draft.")],
            request(MESSAGE),
        )
        assert proposals(result) == []
        assert tool_results(model)[0]["rejections"] == [{"code": "INVALID_INPUT", "field": field}]


@pytest.mark.parametrize(
    ("operation", "unresolved"),
    [
        ({"type": "REVERSE_DIRECTION", "edgeId": "999999"}, "999999"),
        ({**SET_GREEN, "phaseId": "phase-9"}, "phase-9"),
        ({**SET_GREEN, "junctionId": "1234567"}, "1234567"),
        ({"type": "REMOVE_TRANSIT_ROUTE", "routeId": "route-ghost-9"}, "route-ghost-9"),
        ({**HEADWAY, "stopIds": ["stop-synth-1", "stop-ghost-9"]}, "stop-ghost-9"),
    ],
)
def test_an_unresolved_reference_rejects_the_draft_and_the_reply_names_the_id(
    operation: dict[str, Any], unresolved: str
) -> None:
    """17.7: no draft, the id is named, nothing is repaired or substituted."""
    result, model, _ = run(
        [
            propose([operation]),
            text_turn(f"I could not draft it: {unresolved} is not in this network revision."),
        ],
        request(f"Please change {unresolved}"),
    )
    assert result.status == 200 and result.category is None, result.body
    assert proposals(result) == [] and unresolved in result.body["reply"]
    [seen] = tool_results(model)
    assert seen["rejections"][0]["code"] == "UNKNOWN_REFERENCE"
    assert seen["rejections"][0]["ids"] == [unresolved]


def test_a_rejected_call_makes_no_number_quotable() -> None:
    """A model cannot launder a number by putting it in an id of a call that fails."""
    reply = "The road segment 7777 does not exist, but 7777 would be nice."
    result, _, _ = run(
        [
            propose([{"type": "REVERSE_DIRECTION", "edgeId": "7777"}]),
            text_turn(reply),
            text_turn("It could not be drafted. Roads 7777 cannot be found."),
        ],
        request("Reverse the road segment with the biggest jam"),
    )
    assert result.status == 200 and result.category == "UNGROUNDED_NUMBER"
    assert result.body["reply"] == UNVERIFIED_NUMBER_REPLIES["en-US"]
    assert result.body["uiActions"] == [] and result.offending_tokens == 1


def test_a_refusal_after_a_good_draft_leaves_no_card() -> None:
    result, _, _ = run(
        [
            propose([REVERSE]),
            propose([{"type": "REVERSE_DIRECTION", "edgeId": "999999"}]),
            text_turn("I could not draft the second change."),
        ],
        request(f"Reverse {EDGE_ID} and 999999"),
    )
    assert proposals(result) == []


# ------------------------------------------------------------------ roles and scope (17.2, 17.3)


def _holds(role: str, permission: str) -> bool:
    return bool(
        authorize(role=role, permission=permission, is_project_member=True, is_run_creator=False)[
            "allowed"
        ]
    )


@pytest.mark.parametrize(
    "role", ["simtj-admin", "simtj-scenario-admin", "simtj-scenario-runner", "simtj-player"]
)
def test_the_tool_exists_only_for_roles_that_hold_proposal_request(role: str) -> None:
    if not _holds(role, "helper.use"):
        pytest.skip("role cannot chat at all")
    allowed = _holds(role, "proposal.request")
    result, model, _ = run(
        [text_turn("Your role cannot request edits. I can explain instead.")],
        request("Make the green time 100 s"),
        role=role,
    )
    assert result.status == 200
    assert (PROPOSE_TOOL_NAME in tool_names(model)) is allowed
    framing = model.requests[0]["messages"][0]["content"][0]["text"]
    assert ("Edit proposals: AVAILABLE." in framing) is allowed
    if not allowed:
        assert "Edit proposals: NO_PERMISSION." in framing
        assert proposals(result) == []


def test_a_viewer_cannot_get_a_draft_even_if_the_model_calls_the_tool() -> None:
    result, model, _ = run(
        [propose([SET_GREEN]), text_turn("Your role cannot request edits.")],
        request("Make the green time 100 s"),
        role="simtj-player",
    )
    assert proposals(result) == []
    assert PROPOSE_TOOL_NAME not in tool_names(model)


@pytest.mark.parametrize(
    "missing",
    [
        ("scenarioId", "scenarioVersionId"),
        ("scenarioVersionId",),
        ("areaId", "networkRevisionId", "scenarioId", "scenarioVersionId"),
    ],
)
def test_a_request_without_the_full_scope_gets_text_only(missing: tuple[str, ...]) -> None:
    req = request("Make the green time 100 s")
    for key in missing:
        del req[key]
    if "areaId" in missing:
        req["context"] = {**req["context"], "selectedSignalIds": []}
    result, model, _ = run([text_turn("Please open a scenario in the editor first.")], req)
    assert result.status == 200 and proposals(result) == []
    assert PROPOSE_TOOL_NAME not in tool_names(model)
    assert "Edit proposals: NO_SCOPE." in model.requests[0]["messages"][0]["content"][0]["text"]


def test_the_tool_set_has_fourteen_tools_for_a_proposer_and_thirteen_otherwise() -> None:
    _, with_tool, _ = run([text_turn("Hi.")], request("hello"))
    _, without, _ = run([text_turn("Hi.")], request("hello", scope=False))
    assert len(tool_names(with_tool)) == len(TOOL_NAMES) + 1 == 14
    assert len(tool_names(without)) == len(TOOL_NAMES) == 13
    assert PROPOSE_TOOL_NAME in [s["name"] for s in TOOL_SPECS]


def test_a_question_turn_is_unchanged_by_the_proposal_tool() -> None:
    """17.55: no edit request means the DC-49 and DC-53 behavior and an empty uiActions."""
    result, _, _ = run(
        [
            tool_turn("get_signal_programs", "t1", {}),
            text_turn("The selected signal has a cycle of 90 seconds."),
        ],
        request("How long is the cycle of this signal?"),
    )
    assert result.status == 200 and result.body["uiActions"] == []
    assert parse_contract("HelperChatResponse", result.body).ok


# ------------------------------------------------------------------ grounding (17.20 to 17.24)


def test_a_number_the_model_computed_is_not_grounded_even_next_to_a_draft() -> None:
    reply = "Draft ready: the cycle becomes 151 seconds, a rise of 61, about 40 percent."
    result, _, _ = run(
        [propose([SET_GREEN]), text_turn(reply), text_turn(reply)],
        request("I'd like to increase the time of green to 100s"),
    )
    assert result.category == "UNGROUNDED_NUMBER"  # 40 is nobody's number
    assert result.body["uiActions"] == [] and result.body["citations"] == []
    # The percentage sentence is refused whole: 151 and 61 are grounded numbers, but a sentence
    # that pairs a number with a percentage reads as a predicted change (17.22).
    assert result.offending_tokens == 3


def test_a_grounded_number_in_a_sentence_about_a_metric_is_still_refused() -> None:
    reply = "Draft ready. The total delay falls by 61 seconds."
    result, _, _ = run(
        [propose([SET_GREEN]), text_turn(reply), text_turn("Draft ready. Review the card.")],
        request("I'd like to increase the time of green to 100s"),
    )
    assert result.category is None  # repaired
    [draft] = proposals(result)
    assert draft["operations"][0]["durationSeconds"] == 100


def test_the_repair_turn_can_still_save_a_proposal_turn() -> None:
    result, model, _ = run(
        [
            propose([SET_GREEN]),
            text_turn("Draft ready, cycle 999 seconds."),
            text_turn("Draft ready: the green phase goes to 100 seconds."),
        ],
        request("I'd like to increase the time of green to 100s"),
    )
    assert result.status == 200 and result.category is None and len(proposals(result)) == 1
    assert len(model.requests) == 3


def test_ungrounded_after_repair_returns_no_draft_and_logs_only_a_count(
    caplog: pytest.LogCaptureFixture,
) -> None:
    bad = "Draft ready, and delay drops by 4242 seconds."
    with caplog.at_level(logging.INFO, logger="simtj.planning"):
        result, _, _ = run(
            [propose([SET_GREEN]), text_turn(bad), text_turn(bad)],
            request("I'd like to increase the time of green to 100s"),
        )
    assert result.category == "UNGROUNDED_NUMBER"
    assert result.body["reply"] == UNVERIFIED_NUMBER_REPLIES["en-US"]
    assert result.body["uiActions"] == [] and result.body["citations"] == []
    lines = [json.loads(r.getMessage()) for r in caplog.records if r.name == "simtj.planning"]
    [failed] = [line for line in lines if line["event"] == "helper.failed"]
    assert failed["failureCategory"] == "UNGROUNDED_NUMBER" and failed["offendingTokenCount"] == 1
    assert "4242" not in caplog.text and "delay" not in caplog.text


def test_a_guardrail_intervention_drops_the_draft() -> None:
    result, _, _ = run(
        [propose([SET_GREEN]), guardrail_turn()],
        request("I'd like to increase the time of green to 100s"),
    )
    assert result.category == "GUARDRAIL_INTERVENED" and result.body["uiActions"] == []


def test_a_policy_violation_drops_the_draft() -> None:
    result, _, _ = run(
        [propose([SET_GREEN]), text_turn("Draft ready <simtj-data source='x'> yes")],
        request("I'd like to increase the time of green to 100s"),
    )
    assert result.category == "FORGED_MARKUP" and result.body["uiActions"] == []


def test_a_tool_failure_leaves_no_card() -> None:
    api = helper_api()
    api.world.fail["version"] = 503  # the read that names the demand revision (assumption)
    result, model, _ = run(
        [propose([SET_GREEN]), text_turn("I could not prepare the draft.")],
        request("I'd like to increase the time of green to 100s"),
        api=api,
    )
    assert proposals(result) == []
    assert tool_results(model) == [] or tool_results(model)[0].get("ok") is not True


def test_a_replayed_turn_returns_the_same_draft() -> None:
    cache = IdempotencyCache()
    req = request("Reverse the direction of the road segment " + EDGE_ID)
    first, _, _ = run([propose([REVERSE]), text_turn("Draft ready.")], req, cache=cache)
    second, _, _ = run([], req, cache=cache)
    assert proposals(first) == proposals(second) != []


def test_the_tool_cap_is_eight_and_a_draft_fits_after_seven_reads() -> None:
    assert MAX_HELPER_TOOL_CALLS == 8
    reads = [tool_turn("lookup_sumo_term", f"r{i}", {"term": "phase"}) for i in range(7)]
    result, _, _ = run(
        [*reads, propose([REVERSE]), text_turn("Draft ready.")], request("Reverse " + EDGE_ID)
    )
    assert result.status == 200 and len(proposals(result)) == 1


def test_a_ninth_call_is_over_budget() -> None:
    reads = [tool_turn("lookup_sumo_term", f"r{i}", {"term": "phase"}) for i in range(8)]
    result, _, _ = run([*reads, propose([REVERSE]), text_turn("x")], request("Reverse " + EDGE_ID))
    assert result.status == 503 and result.category == "BUDGET"


# ------------------------------------------------------------------ prompt, tool set, text rule


def test_prompt_and_tool_set_versions_describe_the_proposal_tool() -> None:
    prompt = load_system_prompt()
    assert "propose_scenario_edit" in prompt and "Edit proposals: NO_PERMISSION" in prompt
    assert "thirteen read-only tools, and `propose_scenario_edit`" in prompt
    assert PROMPT_VERSION.startswith("helper-system@1+")
    assert len(TOOL_SET_VERSION) == 64


def test_predicted_quantity_tokens_finds_metric_and_percent_sentences_only() -> None:
    text = "The green goes to 100 seconds. Travel time drops 61 s. About 5 % less. Cycle 151."
    assert predicted_quantity_tokens(text) == ["61", "5"]
    assert predicted_quantity_tokens("La demora baja 61 s.") == ["61"]
    assert predicted_quantity_tokens("The route has 2 stops and runs every 8 minutes.") == []
