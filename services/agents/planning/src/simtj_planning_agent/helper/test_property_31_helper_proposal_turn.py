"""Property 31: a Helper proposal turn returns a draft exactly when every precondition holds.

MODEL MODE: SYNTHETIC scripted model; the tools, reference resolution, numeric guard and response
parse are the real code over the Fixture_Api FAKE.

*For all* caller roles (the four Roles and an absent role), request scopes (the scope ids
present or absent; ``areaId`` alone may be absent, the study area then comes from the bound
scenario as on the replay and comparison pages), operation sets (direction change, signal phase, transit headway, an operation
naming an unresolved edge, an operation with an out-of-range parameter) and reply kinds (clean,
ungrounded then clean on the repair turn, ungrounded twice), a Helper_Chat turn:

1. carries at most one ``proposeScenarioEdit`` and no other new action type;
2. carries it exactly when the role holds ``helper.use`` and ``proposal.request``, the scope is
   complete, every operation resolves and is valid, and the reply is grounded (after at most one
   repair turn);
3. registers ``propose_scenario_edit`` exactly when the role and scope allow it;
4. issues only GET requests to the API and the artifact bucket (the product agent is read-only);
5. returns a body that parses as ``HelperAgentChatResponse``, and a draft whose operations resolve
   in the stated ``networkRevisionId`` and carry distinct, server-minted ``opId`` values;
6. returns ``uiActions: []`` and no citations for the ungrounded-twice outcome.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.5, 17.7, 17.23**
"""

from typing import Any, Final

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import authorize, check_patch_set_references, load_json, parse_contract

from simtj_planning_agent.helper.chat import run_helper_chat
from simtj_planning_agent.helper.proposal import PROPOSE_TOOL_NAME
from simtj_planning_agent.testing.fixture_api import ZONA_RIO
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    EDGE_ID,
    ROUTES,
    SIGNALIZED_JUNCTION,
    SUB_A,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scripted_model import text_turn, tool_turn

ROLES: Final = (
    "simtj-admin",
    "simtj-scenario-admin",
    "simtj-scenario-runner",
    "simtj-player",
    None,
)
SCOPES: Final = {  # name -> the request keys removed (every combination here is a valid request)
    "full": (),
    "no-area": ("areaId",),  # the replay and comparison pages: area from the bound scenario
    "no-scenario": ("scenarioId", "scenarioVersionId"),
    "no-version": ("scenarioVersionId",),
    "no-network": ("areaId", "networkRevisionId", "scenarioId", "scenarioVersionId"),
}
COMPLETE_SCOPES: Final = ("full", "no-area")
OPERATIONS: Final[dict[str, list[dict[str, Any]]]] = {
    "direction": [{"type": "REVERSE_DIRECTION", "edgeId": EDGE_ID}],
    "signal": [
        {
            "type": "SET_SIGNAL_PHASE",
            "junctionId": SIGNALIZED_JUNCTION,
            "phaseId": "phase-1",
            "durationSeconds": 12,
        }
    ],
    "headway": [
        {
            "type": "UPSERT_TRANSIT_ROUTE",
            "routeId": "route-synth-1",
            "mode": "BUS",
            "stopIds": ["stop-synth-1", "stop-synth-2"],
            "headwayMinutes": 9,
        }
    ],
    "unresolved": [{"type": "REVERSE_DIRECTION", "edgeId": "no-such-edge"}],
    "out-of-range": [
        {
            "type": "SET_SIGNAL_PHASE",
            "junctionId": SIGNALIZED_JUNCTION,
            "phaseId": "phase-1",
            "durationSeconds": 301,
        }
    ],
}
VALID_OPERATIONS: Final = {"direction", "signal", "headway"}
CLEAN: Final = "The draft is ready for review. Nothing is applied or simulated."
INVENTED: Final = "The draft is ready and cuts the wait by 8675 seconds."
REPLIES: Final = {
    "clean": [text_turn(CLEAN)],
    "repaired": [text_turn(INVENTED), text_turn(CLEAN)],
    "ungrounded-twice": [text_turn(INVENTED), text_turn(INVENTED)],
}
_FILE_INDEX: Final = load_json((ZONA_RIO / "reference/network-id-index.json").read_bytes())
# The committed fixture has no transit; ``helper_api`` adds the SYNTHETIC routes of ``ROUTES``.
INDEX: Final = {
    **_FILE_INDEX,
    "transitRouteIds": list(ROUTES),
    "transitStopIds": [s for route in ROUTES.values() for s in route["stops"]],
}


def _holds(role: str | None, permission: str) -> bool:
    if role is None:
        return False
    result = authorize(
        role=role, permission=permission, is_project_member=True, is_run_creator=False
    )
    return bool(result["allowed"])


def _request(scope: str) -> dict[str, Any]:
    req = chat_request(
        message="Please make that change",
        scenarioId="scn-zona-rio-a",
        scenarioVersionId="v000002",
    )
    for key in SCOPES[scope]:
        req.pop(key, None)
    if "networkRevisionId" in SCOPES[scope]:  # a selection needs a network revision
        req["context"] = {**req["context"], "selectedEdgeIds": []}
    return req


@given(
    role=st.sampled_from(ROLES),
    scope=st.sampled_from(sorted(SCOPES)),
    operations=st.sampled_from(sorted(OPERATIONS)),
    reply=st.sampled_from(sorted(REPLIES)),
)
def test_property_31_helper_proposal_turn(
    role: str | None, scope: str, operations: str, reply: str
) -> None:
    api = helper_api()
    can_chat = _holds(role, "helper.use")
    can_propose = can_chat and _holds(role, "proposal.request") and scope in COMPLETE_SCOPES
    call = tool_turn(
        PROPOSE_TOOL_NAME,
        "tp",
        {"operations": OPERATIONS[operations], "rationale": "As the user asked."},
    )
    turns = [*([call] if can_propose else []), *REPLIES[reply]]
    deps, model = make_deps(api, turns)
    result = run_helper_chat(_request(scope), make_token(SUB_A, role), CORRELATION_ID, deps)

    # 4: read-only, whatever happened.
    assert {r.method for r in api.requests} <= {"GET"}
    if not can_chat:
        assert result.status == 403 and not model.requests
        return
    assert result.status == 200, result.body

    # 3: the tool is registered exactly when the role and scope allow it.
    names = [t.get("toolSpec", t)["name"] for t in model.requests[0]["tool_specs"]]
    assert (PROPOSE_TOOL_NAME in names) is can_propose

    # 5: the body is a valid agent response; 1: at most one new action.
    assert parse_contract("HelperAgentChatResponse", result.body).ok, result.body
    drafts = [a for a in result.body["uiActions"] if a["type"] == "proposeScenarioEdit"]
    assert len(drafts) <= 1
    assert {a["type"] for a in result.body["uiActions"]} <= {"proposeScenarioEdit"}

    # 2: the draft is present exactly when every precondition holds.
    expected = can_propose and operations in VALID_OPERATIONS and reply != "ungrounded-twice"
    assert (len(drafts) == 1) is expected, (role, scope, operations, reply)

    if drafts:
        ops = drafts[0]["operations"]
        patch_set = {"baseNetworkRevisionId": INDEX["networkRevisionId"], "operations": ops}
        assert check_patch_set_references(patch_set, INDEX) == []  # resolves in the revision
        assert len({op["opId"] for op in ops}) == len(ops)
    if reply == "ungrounded-twice" and can_propose:  # 6
        assert result.category == "UNGROUNDED_NUMBER"
        assert result.body["uiActions"] == [] and result.body["citations"] == []
