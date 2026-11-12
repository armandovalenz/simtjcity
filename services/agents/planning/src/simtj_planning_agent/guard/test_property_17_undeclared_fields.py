from typing import Any

from hypothesis import assume, given
from hypothesis import strategies as st
from simtj_contracts import to_wire
from simtj_contracts.canonical_json import canonical_json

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

_DECLARED = {
    "schemaVersion",
    "proposalId",
    "projectId",
    "sourceScenarioVersionId",
    "baseNetworkRevisionId",
    "goal",
    "locale",
    "correlationId",
    "createdAt",
    "candidates",
    "requiresUserApproval",
    "candidateId",
    "operations",
    "rationale",
    "assumptions",
    "risks",
    "expectedDirection",
    "validated",
}
_NAMES = st.one_of(
    st.sampled_from(
        ["predictedTravelTimeSeconds", "expectedImprovementPercent", "simulatedDelay", "score"]
    ),
    st.from_regex(r"[a-z][A-Za-z]{2,20}", fullmatch=True),
)


def _keys(value: Any) -> set[str]:
    if isinstance(value, dict):
        return set(value) | {k for v in value.values() for k in _keys(v)}
    if isinstance(value, list):
        return {k for v in value for k in _keys(v)}
    return set()


@given(
    name=_NAMES,
    where=st.sampled_from(["top", "candidate"]),
    value=st.integers() | st.text(max_size=8),
)
def test_property_17_undeclared_fields_never_reach_storage(
    name: str, where: str, value: Any
) -> None:
    """Feature: ai-planning-agent, Property 17: Undeclared fields never reach storage

    Validates: Requirements 3.8
    """
    assume(name not in _DECLARED)
    ctx = make_ctx()
    first, second = (
        make_candidate(ctx, candidate_id="cand-a"),
        make_candidate(ctx, candidate_id="cand-b"),
    )
    top: dict[str, Any] = {}
    if where == "top":
        top[name] = value
    else:
        first[name] = value
    result = guard_output(
        to_raw(make_output([first, second], **top)), ctx, make_index(), ToolLedger(), TEST_WORDING
    )
    if where == "top":
        assert result.proposal is None and result.attempt_error == "TOP_LEVEL_SCHEMA"
        return
    assert result.proposal is not None
    assert [c.candidate_id for c in result.proposal.candidates] == ["cand-b"]
    assert [r.reason for r in result.rejections] == ["SCHEMA"]
    stored = to_wire(result.proposal)
    assert name not in _keys(stored)
    # As a key: a short name can occur inside other text (e.g. "ari" in sourceScenarioVersionId).
    assert f'"{name}":' not in canonical_json(stored)
