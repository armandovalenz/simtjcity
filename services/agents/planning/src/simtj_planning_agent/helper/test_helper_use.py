"""``helper.use`` gate: chat and memory list/clear (DC-50).
The gate runs after the membership check and before any model, tool, session or memory call.
Property 'helper.use by role' validates the contract matrix: Admin and Scenario Admin allowed,
Scenario Runner and 3D Player (and no role) denied with FORBIDDEN; a non-member is NOT_FOUND
whatever the role.
"""

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import PERMISSION_MATRIX

from simtj_planning_agent.helper.chat import (
    run_helper_chat,
    run_memory_clear,
    run_memory_list,
)
from simtj_planning_agent.testing.fakes import PROJECT_ID
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    IDEMPOTENCY_KEY,
    ROLE_NAMES,
    SUB_A,
    SUB_B,
    InMemoryRecords,
    SessionLog,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scripted_model import text_turn

ALLOWED = ("simtj-admin", "simtj-scenario-admin")
DENIED = ("simtj-scenario-runner", "simtj-player")
CLEAR = {"projectId": PROJECT_ID, "scope": "ALL", "idempotencyKey": IDEMPOTENCY_KEY}


def _all_ops(role: str | None, sub: str = SUB_A):
    records = InMemoryRecords()
    sessions = SessionLog()
    deps, model = make_deps(
        helper_api(), [text_turn("A junction is where road segments meet.")], records, sessions
    )
    token = make_token(sub, role)
    chat = run_helper_chat(chat_request(), token, CORRELATION_ID, deps)
    listed = run_memory_list({"projectId": PROJECT_ID}, token, CORRELATION_ID, deps)
    cleared = run_memory_clear(CLEAR, token, CORRELATION_ID, deps)
    return (chat, listed, cleared), model, sessions


def test_matrix_matches_the_agent_expectation() -> None:
    grants = {r: PERMISSION_MATRIX[r]["helper.use"] for r in ROLE_NAMES}
    assert grants == {
        "simtj-admin": "ALLOW",
        "simtj-scenario-admin": "ALLOW",
        "simtj-scenario-runner": "DENY",
        "simtj-player": "DENY",
    }


@pytest.mark.parametrize("role", ALLOWED)
def test_allowed_roles_reach_chat_and_memory(role: str) -> None:
    (chat, listed, cleared), model, _ = _all_ops(role)
    assert (chat.status, listed.status, cleared.status) == (200, 200, 200)
    assert model.requests


@pytest.mark.parametrize("role", [*DENIED, None])
def test_denied_roles_are_forbidden_before_any_model_session_or_memory_call(
    role: str | None,
) -> None:
    results, model, sessions = _all_ops(role)
    for result in results:
        assert result.status == 403
        assert result.body["code"] == "FORBIDDEN"
        assert result.body["correlationId"] == CORRELATION_ID
    assert model.requests == [] and sessions.calls == []


def test_denied_clear_deletes_nothing() -> None:
    records = InMemoryRecords()
    records.add("rec-1", "x")
    deps, _ = make_deps(helper_api(), [], records)
    result = run_memory_clear(CLEAR, make_token(SUB_A, "simtj-player"), CORRELATION_ID, deps)
    assert result.status == 403 and records.deleted == [] and len(records.records) == 1


@pytest.mark.parametrize("role", ROLE_NAMES)
def test_non_member_is_not_found_whatever_the_role(role: str) -> None:
    results, model, _ = _all_ops(role, sub=SUB_B)  # SUB_B is not a project member
    assert {r.status for r in results} == {404}
    assert model.requests == []


@given(role=st.sampled_from([*ROLE_NAMES, None]))
def test_property_helper_use_by_role(role: str | None) -> None:
    """Property: helper.use by role. Validates: DC-50 (helper.use), contract matrix."""
    (chat, listed, cleared), model, sessions = _all_ops(role)
    if role in ALLOWED:
        assert (chat.status, listed.status, cleared.status) == (200, 200, 200)
    else:
        assert {r.status for r in (chat, listed, cleared)} == {403}
        assert {r.body["code"] for r in (chat, listed, cleared)} == {"FORBIDDEN"}
        assert model.requests == [] and sessions.calls == []
