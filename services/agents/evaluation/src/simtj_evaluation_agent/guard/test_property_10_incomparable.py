"""Feature: ai-evaluation-agent, Property 10: Incomparable comparisons are disclosed, never
ranked.

Validates: Requirements 2.7, 2.3, 2.4, 2.5, 2.6
"""

import json
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.guard.guard import guard_report
from simtj_evaluation_agent.guard.wording import WINNER_WORDING, all_locales
from simtj_evaluation_agent.testing.generators import (
    LOCALES,
    accepted_output,
    comparisons,
    context_for,
    ledger_for,
)
from simtj_evaluation_agent.worker.context import comparability_notes

WINNERS = all_locales(WINNER_WORDING)
_FIELDS = ("narrative", "caveat", "recommendation")


def _cased(phrase: str, mode: int) -> str:
    return (phrase, phrase.upper(), phrase.title(), phrase.swapcase())[mode]


def _bogus_finding(ctx: Any) -> dict[str, Any]:
    c = ctx.comparison
    return {
        "metric": "meanTravelTimeSeconds",
        "candidateRunId": c.comparison_run_ids[0],
        "baseline": 10.0,
        "candidate": 8.0,
        "delta": -2.0,
        "unit": "seconds",
        "outcome": "IMPROVED",
        "evidenceRunIds": [c.baseline_run_id, c.comparison_run_ids[0]],
    }


@given(
    comparisons(comparable=False),
    st.sampled_from(LOCALES),
    st.booleans(),
    st.booleans(),
    st.one_of(st.none(), st.sampled_from(WINNERS)),
    st.sampled_from(_FIELDS),
    st.integers(0, 3),
)
def test_property_10_incomparable_is_disclosed_never_ranked(
    c: Any,
    locale: str,
    add_finding: bool,
    drop_sentence: bool,
    winner: str | None,
    field: str,
    case_mode: int,
) -> None:
    ctx = context_for(c, locale)
    from simtj_evaluation_agent.guard.sentences import FIXED_SENTENCES

    output = accepted_output(ctx)
    expected: set[str] = set()
    if add_finding:
        output["findings"] = [_bogus_finding(ctx)]
        expected.add("FINDINGS_ON_INCOMPARABLE")
    if drop_sentence:
        output["narrative"] = output["narrative"].replace(
            FIXED_SENTENCES[locale].not_comparable, ""
        )
        expected.add("FIXED_SENTENCE_MISSING")
    if winner is not None:
        text = f" {_cased(winner, case_mode)} "
        if field == "narrative":
            output["narrative"] += text
        elif field == "caveat":
            output["caveats"] = [output["caveats"][0] + text]
        else:
            output["recommendation"] += text
        expected.add("WINNER_CLAIM_ON_INCOMPARABLE")
    result = guard_report(json.dumps(output), ctx, ledger_for(c))
    if add_finding:
        # RF-13 fails the Contract first (steps 1 to 3 stop there); the product rule is named too.
        expected = {"FINDINGS_ON_INCOMPARABLE"}
    if not expected:
        assert result.report is not None, result.reasons
        assert not result.report.findings
        assert list(result.report.comparability_notes) == list(comparability_notes(c))
        assert len(result.report.comparability_notes) == len(c.mismatches)
    else:
        assert result.report is None
        assert expected <= set(result.reasons), (expected, result.reasons)
