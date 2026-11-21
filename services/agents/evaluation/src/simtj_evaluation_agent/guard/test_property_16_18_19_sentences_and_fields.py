"""Feature: ai-evaluation-agent, Property 16: Fixed sentences follow the Report_Locale, and
wording lists apply in both locales.

Validates: Requirements 18.7, 18.4, 18.10, 5.4, 5.6, 5.7

Feature: ai-evaluation-agent, Property 18: The recommendation names the goal metric, and
caveats are required.

Validates: Requirements 5.4, 5.5

Feature: ai-evaluation-agent, Property 19: Undeclared fields never reach storage.

Validates: Requirements 5.8
"""

import json
from typing import Any

from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import GOAL_METRIC, EvaluationReport
from simtj_evaluation_agent.guard.guard import guard_report
from simtj_evaluation_agent.guard.sentences import FIXED_SENTENCES
from simtj_evaluation_agent.guard.wording import PREDICTION_WORDING, all_locales
from simtj_evaluation_agent.testing.generators import (
    GOALS,
    LOCALES,
    accepted_output,
    comparisons,
    context_for,
    ledger_for,
)

PREDICTIONS = all_locales(PREDICTION_WORDING)
DECLARED = {field.alias or name for name, field in EvaluationReport.model_fields.items()} | set(
    EvaluationReport.model_fields
)


@given(
    comparisons(),
    st.sampled_from(LOCALES),
    st.sampled_from(GOALS),
    st.sampled_from(
        [
            "other_locale_synthetic",
            "drop_demand_kind",
            "prediction",
            "drop_prefix",
            "drop_synthetic",
        ]
    ),
    st.sampled_from(PREDICTIONS),
)
def test_property_16_fixed_sentences_follow_the_locale(
    c: Any, locale: str, goal: str | None, mutation: str, phrase: str
) -> None:
    ctx = context_for(c, locale, goal)
    ledger = ledger_for(c)
    mine, other = (
        FIXED_SENTENCES[locale],
        FIXED_SENTENCES["es-MX" if locale == "en-US" else "en-US"],
    )
    base = accepted_output(ctx)
    assert guard_report(json.dumps(base), ctx, ledger).report is not None
    out = {**base, "caveats": list(base["caveats"])}
    if mutation == "other_locale_synthetic":
        out["narrative"] = out["narrative"].replace(mine.synthetic, other.synthetic)
        expected = "FIXED_SENTENCE_MISSING"
    elif mutation == "drop_demand_kind":
        assume(c.comparison_kind == "DEMAND")
        out["narrative"] = out["narrative"].replace(mine.demand_kind, "")
        expected = "FIXED_SENTENCE_MISSING"
    elif mutation == "prediction":
        out["narrative"] += f" This {phrase} things."
        expected = "PREDICTIVE_CLAIM"
    elif mutation == "drop_prefix":
        out["recommendation"] = out["recommendation"].replace(mine.recommendation_prefix, "")
        expected = "FIXED_SENTENCE_MISSING"
    else:
        out["narrative"] = out["narrative"].replace(mine.synthetic, "")
        expected = "FIXED_SENTENCE_MISSING"
    result = guard_report(json.dumps(out), ctx, ledger)
    assert result.report is None and expected in result.reasons, (mutation, result.reasons)
    # A STREET_CHANGE report never needs the Demand_Kind_Sentence.
    if c.comparison_kind == "STREET_CHANGE":
        assert mine.demand_kind not in base["narrative"]


@given(comparisons(), st.sampled_from(LOCALES), st.sampled_from(list(GOAL_METRIC)))
def test_property_18_recommendation_names_the_goal_metric_and_caveats_are_required(
    c: Any, locale: str, goal: str
) -> None:
    ledger = ledger_for(c)
    ctx = context_for(c, locale, goal)
    base = accepted_output(ctx)
    assert guard_report(json.dumps(base), ctx, ledger).report is not None
    unnamed = {**base, "recommendation": base["recommendation"].replace(GOAL_METRIC[goal], "x")}
    result = guard_report(json.dumps(unnamed), ctx, ledger)
    assert result.report is None and "GOAL_METRIC_NOT_NAMED" in result.reasons
    # With goal null no metric is required.
    no_goal = context_for(c, locale, None)
    assert guard_report(json.dumps(accepted_output(no_goal)), no_goal, ledger).report is not None
    for caveats in ([], None):
        broken = {k: v for k, v in base.items() if k != "caveats"}
        if caveats is not None:
            broken["caveats"] = caveats
        result = guard_report(json.dumps(broken), ctx, ledger)
        assert result.report is None
        assert {"CAVEATS_MISSING", "SCHEMA"} & set(result.reasons)


@given(
    comparisons(),
    st.sampled_from(LOCALES),
    st.text(alphabet="abcdefghijklmnopqrstuvwxyz", min_size=1, max_size=12).filter(
        lambda k: k not in DECLARED
    ),
    st.booleans(),
    st.one_of(st.integers(), st.text(max_size=6), st.none()),
)
def test_property_19_undeclared_fields_never_reach_storage(
    c: Any, locale: str, key: str, inside_finding: bool, value: Any
) -> None:
    ctx = context_for(c, locale)
    ledger = ledger_for(c)
    out = accepted_output(ctx)
    if inside_finding and out["findings"]:
        out["findings"][0][key] = value
    else:
        out[key] = value
    result = guard_report(json.dumps(out), ctx, ledger)
    assert result.report is None
    assert "SCHEMA" in result.reasons
