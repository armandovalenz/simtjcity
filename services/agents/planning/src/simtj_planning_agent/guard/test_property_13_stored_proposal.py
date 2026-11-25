from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import PlanningProposal, parse_contract, to_wire

from simtj_planning_agent.guard.guard import guard_output
from simtj_planning_agent.testing.guard_support import (
    TEST_WORDING,
    make_candidate,
    make_ctx,
    make_index,
    make_output,
    to_raw,
)
from simtj_planning_agent.tools.ledger import ToolLedger

_JUNK = st.one_of(st.none(), st.booleans(), st.integers(), st.text(max_size=20))
_APPROVAL = st.sampled_from([True, False, "true", 1, None])
_VALIDATED = st.sampled_from([False, False, False, True, "false", 0, None])
_GOALS = st.sampled_from(
    [
        "reduce_travel_time",
        "reduce_waiting_time",
        "reduce_total_delay",
        "increase_throughput",
        "reduce_stops",
    ]
)
_LOCALES = st.sampled_from(["en-US", "es-MX"])
_CONTEXT_KEYS = [
    "schemaVersion",
    "proposalId",
    "projectId",
    "sourceScenarioVersionId",
    "baseNetworkRevisionId",
    "goal",
    "locale",
    "correlationId",
    "createdAt",
]


@st.composite
def _case(draw: st.DrawFn) -> dict[str, Any]:
    return {
        "goal": draw(_GOALS),
        "locale": draw(_LOCALES),
        "approval": draw(_APPROVAL),
        "validated": draw(st.lists(_VALIDATED, min_size=1, max_size=4)),
        "junk": {k: draw(_JUNK) for k in _CONTEXT_KEYS},
    }


@given(_case())
def test_property_13_stored_proposals_are_valid_and_carry_server_set_context(
    case: dict[str, Any],
) -> None:
    """Feature: ai-planning-agent, Property 13: Stored proposals are valid and carry server-set context

    Validates: Requirements 3.1, 3.2, 3.3, 4.7, 14.6
    """
    ctx = make_ctx(goal=case["goal"], locale=case["locale"])
    candidates = []
    for i, validated in enumerate(case["validated"]):
        cand = make_candidate(ctx, candidate_id=f"cand-{i}")
        if validated is None:
            del cand["validated"]
        else:
            cand["validated"] = validated
        candidates.append(cand)
    doc = make_output(candidates, requiresUserApproval=case["approval"], **case["junk"])
    if case["approval"] is None:
        del doc["requiresUserApproval"]

    result = guard_output(to_raw(doc), ctx, make_index(), ToolLedger(), TEST_WORDING)

    if case["approval"] is not True:
        assert result.proposal is None
        return
    expected_kept = [i for i, v in enumerate(case["validated"]) if v is False]
    if not expected_kept:
        assert result.proposal is None and result.attempt_error == "NO_CANDIDATE"
        return
    proposal = result.proposal
    assert isinstance(proposal, PlanningProposal)
    assert parse_contract("PlanningProposal", to_wire(proposal)).ok  # a valid contract
    assert (
        proposal.proposal_id,
        proposal.project_id,
        proposal.source_scenario_version_id,
        proposal.base_network_revision_id,
        proposal.goal,
        proposal.locale,
        proposal.correlation_id,
        proposal.created_at,
    ) == (
        ctx.proposal_id,
        ctx.project_id,
        ctx.source_scenario_version_id,
        ctx.base_network_revision_id,
        ctx.goal,
        ctx.locale,
        ctx.correlation_id,
        ctx.created_at,
    )
    assert proposal.requires_user_approval is True
    assert [c.candidate_id for c in proposal.candidates] == [f"cand-{i}" for i in expected_kept]
    assert all(c.validated is False for c in proposal.candidates)
