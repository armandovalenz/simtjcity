"""DC-55: the Helper proposal contracts (Python side).

Mirrors ``src/ai/helper-proposal.test.ts``: the constants, the at-most-one proposal action
rule, the closed public and agent action unions, the literal flags and RF-14b on
``PlanningProposal`` (``goal`` follows ``origin``; a ``HELPER_CHAT`` proposal is one validated
candidate). The ``valid/`` and ``invalid/`` fixtures are walked by ``test_fixtures.py``; this
file adds the rules those fixtures do not enumerate, and four properties over the refinement
twins:

- Property P2: at most one ``reviewScenarioProposal`` per public reply and one
  ``proposeScenarioEdit`` per agent reply.
- Property P3: neither reply schema accepts the other side's action.
- Property P4: the literal flags hold and operations number 1 to ``MAX_HELPER_PROPOSAL_OPERATIONS``.
- Property P5 (RF-14b): ``goal`` is present exactly when ``origin`` is absent or
  ``PLANNING_REQUEST``, and a ``HELPER_CHAT`` proposal has one validated candidate.

Validates: DC-55; ai-planning-agent Requirement 17.5, 17.10, 17.11, 17.18, 17.55.
"""

import copy
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts import (
    ERROR_CODE_TABLE,
    HELPER_AGENT_UI_ACTION_TYPES,
    HELPER_PROPOSAL_FAILURES,
    HELPER_UI_ACTION_TYPES,
    MAX_HELPER_PROPOSAL_OPERATIONS,
    PROPOSAL_DECISIONS,
    PROPOSAL_ORIGINS,
)
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json, parse_contract

CORRELATION_ID = "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b"


def _fixture(relative: str) -> dict[str, Any]:
    return load_json((FIXTURES_DIR / relative).read_bytes())


REVIEW = _fixture(
    "valid/helper-review-scenario-proposal-action/unversioned/example-review-action.json"
)
DRAFT = _fixture("valid/helper-propose-scenario-edit-action/unversioned/example-draft.json")
HELPER_PROPOSAL = _fixture("valid/planning-proposal/1.1.0/helper-chat-proposal-without-goal.json")
ENVELOPE: dict[str, Any] = {
    "sessionId": "session-0123456789abcdef",
    "reply": "I prepared a proposal.",
    "citations": [],
    "disclosure": "AI",
    "correlationId": CORRELATION_ID,
}


def _pairs(contract: str, doc: object) -> set[tuple[str, str]]:
    result = parse_contract(contract, doc)
    if result.ok:
        return set()
    assert result.issues is not None
    return {(fe.path, fe.code) for fe in result.issues.field_errors}


def test_constants_match_the_contract_vocabulary() -> None:
    assert tuple(HELPER_UI_ACTION_TYPES) == (
        "highlightTransitRoutes",
        "reviewScenarioProposal",
        "showDelegation",
    )
    assert tuple(HELPER_AGENT_UI_ACTION_TYPES) == (
        "highlightTransitRoutes",
        "proposeScenarioEdit",
        "delegateToPlanning",
        "delegateToEvaluation",
    )
    assert tuple(HELPER_PROPOSAL_FAILURES) == (
        "PROPOSAL_NOT_ALLOWED",
        "PROPOSAL_STALE",
        "PROPOSAL_INVALID",
        "PROPOSAL_UNAVAILABLE",
        "PROPOSAL_RATE_LIMITED",
    )
    assert tuple(PROPOSAL_ORIGINS) == ("PLANNING_REQUEST", "HELPER_CHAT")
    assert tuple(PROPOSAL_DECISIONS) == ("ACCEPTED", "REJECTED")
    assert MAX_HELPER_PROPOSAL_OPERATIONS == 20
    assert ERROR_CODE_TABLE["PROPOSAL_DECIDED"]["http"] == 409
    assert ERROR_CODE_TABLE["PROPOSAL_DECIDED"]["retryable"] is False


def test_examples_parse() -> None:
    assert _pairs("HelperReviewScenarioProposalAction", REVIEW) == set()
    assert _pairs("HelperProposeScenarioEditAction", DRAFT) == set()
    assert _pairs("HelperChatResponse", {**ENVELOPE, "uiActions": [REVIEW]}) == set()
    assert _pairs("HelperAgentChatResponse", {**ENVELOPE, "uiActions": [DRAFT]}) == set()
    assert _pairs("PlanningProposal", HELPER_PROPOSAL) == set()
    assert _pairs("RejectCandidateRequest", {}) == set()


@pytest.mark.parametrize(
    ("flag", "value"),
    [("requiresUserApproval", False), ("validated", False), ("simulated", True)],
)
def test_review_action_flags_are_literal(flag: str, value: bool) -> None:
    assert _pairs("HelperReviewScenarioProposalAction", {**REVIEW, flag: value}) == {
        (f"/{flag}", "INVALID_ENUM")
    }


def test_review_action_has_no_metric_and_draft_has_no_ids() -> None:
    assert _pairs("HelperReviewScenarioProposalAction", {**REVIEW, "meanTravelTimeSeconds": 1}) == {
        ("/meanTravelTimeSeconds", "UNDECLARED_PROPERTY")
    }
    assert _pairs("HelperProposeScenarioEditAction", {**DRAFT, "proposalId": "prop-x"}) == {
        ("/proposalId", "UNDECLARED_PROPERTY")
    }


def test_a_proposal_stored_before_dc55_still_parses() -> None:
    stored = {
        **copy.deepcopy(HELPER_PROPOSAL),
        "schemaVersion": "1.0.0",
        "goal": "reduce_travel_time",
    }
    del stored["origin"]
    assert _pairs("PlanningProposal", stored) == set()


def test_reject_body_is_empty_and_strict() -> None:
    assert _pairs("RejectCandidateRequest", {"reason": "no"}) == {
        ("/reason", "UNDECLARED_PROPERTY")
    }


@given(
    extra=st.integers(min_value=2, max_value=3),
    index=st.integers(min_value=0, max_value=1),
)
def test_property_p2_at_most_one_proposal_action(extra: int, index: int) -> None:
    """Property P2. Validates: DC-55, 17.5, 17.11."""
    highlight = {"type": "highlightTransitRoutes", "routeIds": ["bus-01"]}
    review_actions = [copy.deepcopy(REVIEW) for _ in range(extra)]
    actions = [*review_actions[:index], highlight, *review_actions[index:]]
    pairs = _pairs("HelperChatResponse", {**ENVELOPE, "uiActions": actions})
    seen = [i for i, a in enumerate(actions) if a["type"] == "reviewScenarioProposal"]
    assert pairs == {(f"/uiActions/{i}", "INVARIANT_VIOLATED") for i in seen[1:]}
    draft_actions = [copy.deepcopy(DRAFT) for _ in range(extra)]
    agent_pairs = _pairs("HelperAgentChatResponse", {**ENVELOPE, "uiActions": draft_actions})
    assert agent_pairs == {(f"/uiActions/{i}", "INVARIANT_VIOLATED") for i in range(1, extra)}


def test_property_p3_neither_schema_accepts_the_other_side() -> None:
    """Property P3. Validates: DC-55, 17.11, 17.55."""
    public = _pairs("HelperChatResponse", {**ENVELOPE, "uiActions": [DRAFT]})
    agent = _pairs("HelperAgentChatResponse", {**ENVELOPE, "uiActions": [REVIEW]})
    assert any(path.startswith("/uiActions/0") for path, _ in public)
    assert any(path.startswith("/uiActions/0") for path, _ in agent)


@given(
    count=st.integers(min_value=0, max_value=MAX_HELPER_PROPOSAL_OPERATIONS + 3),
    flag=st.sampled_from(["requiresUserApproval", "validated", "simulated"]),
)
def test_property_p4_flags_literal_and_operations_bounded(count: int, flag: str) -> None:
    """Property P4. Validates: DC-55, 17.4, 17.18."""
    template = REVIEW["operations"][0]
    operations = [{**template, "opId": f"op-{i}"} for i in range(count)]
    doc = {**REVIEW, "operations": operations}
    in_bounds = 1 <= count <= MAX_HELPER_PROPOSAL_OPERATIONS
    assert (_pairs("HelperReviewScenarioProposalAction", doc) == set()) is in_bounds
    flipped = {**REVIEW, flag: not REVIEW[flag]}
    assert _pairs("HelperReviewScenarioProposalAction", flipped) == {(f"/{flag}", "INVALID_ENUM")}


@given(
    origin=st.sampled_from([None, *PROPOSAL_ORIGINS]),
    with_goal=st.booleans(),
    validated=st.booleans(),
    candidates=st.integers(min_value=1, max_value=2),
)
def test_property_p5_goal_follows_origin(
    origin: str | None, with_goal: bool, validated: bool, candidates: int
) -> None:
    """Property P5 (RF-14b). Validates: DC-55, 17.10, 17.55."""
    doc = copy.deepcopy(HELPER_PROPOSAL)
    del doc["origin"]
    if origin is not None:
        doc["origin"] = origin
    if with_goal:
        doc["goal"] = "reduce_travel_time"
    first = copy.deepcopy(doc["candidates"][0])
    first["validated"] = validated
    doc["candidates"] = [first]
    if candidates == 2:
        second = copy.deepcopy(first)
        second["candidateId"] = "second"
        second["operations"] = []
        doc["candidates"].append(second)
    helper = origin == "HELPER_CHAT"
    expected: set[tuple[str, str]] = set()
    if helper == with_goal:
        expected.add(("/goal", "INVARIANT_VIOLATED"))
    if helper and not (candidates == 1 and validated):
        expected.add(("/candidates", "INVARIANT_VIOLATED"))
    assert _pairs("PlanningProposal", doc) == expected
