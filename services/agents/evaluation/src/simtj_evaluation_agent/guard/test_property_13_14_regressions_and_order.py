"""Feature: ai-evaluation-agent, Property 13: Regressions are never omitted.

Validates: Requirements 4.7, 4.1, 4.3, 4.4

Feature: ai-evaluation-agent, Property 14: Improvements are listed, order ignores outcome, and
trade-offs are named.

Validates: Requirements 4.2, 4.5, 4.6
"""

import json
from typing import Any

from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import D02_METRICS
from simtj_evaluation_agent.guard.guard import guard_report
from simtj_evaluation_agent.guard.sentences import FIXED_SENTENCES
from simtj_evaluation_agent.testing.generators import (
    GOALS,
    LOCALES,
    accepted_output,
    comparisons,
    context_for,
    ledger_for,
)


def _with(outcome: str) -> st.SearchStrategy[Any]:
    return comparisons(comparable=True).filter(
        lambda c: any(d.outcome == outcome for d in c.deltas)
    )


@given(_with("REGRESSED"), st.sampled_from(LOCALES), st.sampled_from(GOALS), st.data())
def test_property_13_regressions_are_never_omitted(
    c: Any, locale: str, goal: str | None, data: st.DataObject
) -> None:
    ctx = context_for(c, locale, goal)
    ledger = ledger_for(c)
    base = accepted_output(ctx)
    assert guard_report(json.dumps(base), ctx, ledger).report is not None
    regressed = [f for f in base["findings"] if f["outcome"] == "REGRESSED"]
    removed = data.draw(st.sampled_from(regressed))
    omitted = {**base, "findings": [f for f in base["findings"] if f is not removed]}
    result = guard_report(json.dumps(omitted), ctx, ledger)
    assert result.report is None and "REGRESSION_OMITTED" in result.reasons
    # The first missing entry is the one removed (every other REGRESSED entry is still present).
    assert result.detail is not None
    assert (result.detail.candidate_run_id, result.detail.metric) == (
        removed["candidateRunId"],
        removed["metric"],
    )
    metric = data.draw(st.sampled_from(sorted({f["metric"] for f in regressed})))
    unnamed = {**base, "narrative": base["narrative"].replace(metric, "that metric")}
    result = guard_report(json.dumps(unnamed), ctx, ledger)
    assert result.report is None and "REGRESSION_NOT_NAMED" in result.reasons


@given(
    comparisons(comparable=True),
    st.sampled_from(LOCALES),
    st.sampled_from(GOALS),
    st.data(),
)
def test_property_14_improvements_order_and_trade_offs(
    c: Any, locale: str, goal: str | None, data: st.DataObject
) -> None:
    ctx = context_for(c, locale, goal)
    ledger = ledger_for(c)
    base = accepted_output(ctx)
    run_rank = {run: i for i, run in enumerate(c.comparison_run_ids)}
    metric_rank = {m: i for i, m in enumerate(D02_METRICS)}

    def expected_order(findings: list[dict[str, Any]]) -> list[tuple[str, str]]:
        keys = [(f["candidateRunId"], f["metric"]) for f in findings]
        return sorted(keys, key=lambda k: (run_rank[k[0]], metric_rank[k[1]]))

    permuted = data.draw(st.permutations(base["findings"]))
    accepted = guard_report(json.dumps({**base, "findings": permuted}), ctx, ledger)
    assert accepted.report is not None, accepted.reasons
    got = [(f.candidate_run_id, f.metric) for f in accepted.report.findings]
    assert got == expected_order(base["findings"])  # independent of the permutation and outcome

    improved = [f for f in base["findings"] if f["outcome"] == "IMPROVED"]
    if improved:
        removed = data.draw(st.sampled_from(improved))
        broken = {**base, "findings": [f for f in base["findings"] if f is not removed]}
        result = guard_report(json.dumps(broken), ctx, ledger)
        assert result.report is None and "IMPROVEMENT_OMITTED" in result.reasons

    outcomes = {d.outcome for d in c.deltas}
    term = FIXED_SENTENCES[locale].trade_off_term
    if "IMPROVED" in outcomes and "REGRESSED" in outcomes:
        without = {**base, "narrative": base["narrative"].replace(term, "tension")}
        result = guard_report(json.dumps(without), ctx, ledger)
        assert result.report is None and "TRADE_OFF_MISSING" in result.reasons
    else:
        assume(term not in base["narrative"])
        assert accepted.report is not None  # the term is not required
