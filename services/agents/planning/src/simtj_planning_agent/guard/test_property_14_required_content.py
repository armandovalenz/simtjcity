from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import GOAL_METRIC

from simtj_planning_agent.guard.assumptions import SYNTHETIC_ASSUMPTION_TEXT, synthetic_assumption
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

_GOALS = sorted(GOAL_METRIC)
_MUTATIONS = [
    "none",
    "drop-synthetic",
    "other-locale-text",
    "no-parentheses",
    "other-demand-id",
    "wrong-metric",
    "no-risks",
    "empty-rationale",
    "no-assumptions",
    "no-expected-direction",
]
_EXPECTED = {
    "none": None,
    "drop-synthetic": "SYNTHETIC_ASSUMPTION_MISSING",
    "other-locale-text": "SYNTHETIC_ASSUMPTION_MISSING",
    "no-parentheses": "SYNTHETIC_ASSUMPTION_MISSING",
    "other-demand-id": "SYNTHETIC_ASSUMPTION_MISSING",
    "wrong-metric": "EXPECTED_DIRECTION_METRIC",
    "no-risks": "MISSING_FIELDS",
    "empty-rationale": "MISSING_FIELDS",
    "no-assumptions": "MISSING_FIELDS",
    "no-expected-direction": "MISSING_FIELDS",
}


@given(
    goal=st.sampled_from(_GOALS),
    locale=st.sampled_from(["en-US", "es-MX"]),
    mutation=st.sampled_from(_MUTATIONS),
    metric_shift=st.integers(1, 4),
    demand_suffix=st.text(alphabet="abcdefghij", min_size=1, max_size=6),
)
def test_property_14_every_kept_candidate_carries_the_required_content(
    goal: str, locale: str, mutation: str, metric_shift: int, demand_suffix: str
) -> None:
    """Feature: ai-planning-agent, Property 14: Every kept candidate carries the required content

    Validates: Requirements 3.4, 3.5, 3.6
    """
    demand = f"demand-{demand_suffix}"
    ctx = make_ctx(goal=goal, locale=locale, demand_revision_id=demand)
    cand: dict[str, Any] = make_candidate(ctx)
    other_locale = "es-MX" if locale == "en-US" else "en-US"
    exact = synthetic_assumption(locale, demand)
    metrics = list(GOAL_METRIC.values())

    if mutation == "drop-synthetic":
        cand["assumptions"] = ["Demand will stay as modelled."]
    elif mutation == "other-locale-text":
        cand["assumptions"] = [f"{SYNTHETIC_ASSUMPTION_TEXT[other_locale]} ({demand})"]
    elif mutation == "no-parentheses":
        cand["assumptions"] = [exact.replace(f" ({demand})", f" {demand}")]
    elif mutation == "other-demand-id":
        cand["assumptions"] = [synthetic_assumption(locale, demand + "x")]
    elif mutation == "wrong-metric":
        correct = GOAL_METRIC[goal]
        wrong = metrics[(metrics.index(correct) + metric_shift) % len(metrics)]
        cand["expectedDirection"] = {"metric": wrong, "direction": "INCREASE"}
    elif mutation == "no-risks":
        del cand["risks"]
    elif mutation == "empty-rationale":
        cand["rationale"] = "   "
    elif mutation == "no-assumptions":
        cand["assumptions"] = []
    elif mutation == "no-expected-direction":
        del cand["expectedDirection"]

    result = guard_output(
        to_raw(make_output([cand])), ctx, make_index(), ToolLedger(), TEST_WORDING
    )
    expected = _EXPECTED[mutation]
    if expected is None:
        assert result.proposal is not None and result.rejections == ()
        kept = result.proposal.candidates[0]
        assert exact in kept.assumptions
        assert kept.expected_direction.metric == GOAL_METRIC[goal]  # type: ignore[union-attr]
    else:
        assert result.proposal is None
        assert [r.reason for r in result.rejections] == [expected]
