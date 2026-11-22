"""Unit tests for the Output_Guard, wording, sentences and numeric helpers (task 6.19).

The model output here is SYNTHETIC test input, never a real model response.
"""

import json
from decimal import Decimal

from simtj_evaluation_agent.contracts import check_report_against_comparison
from simtj_evaluation_agent.guard.guard import guard_report
from simtj_evaluation_agent.guard.numeric import mask_ids, numeric_tokens
from simtj_evaluation_agent.guard.sentences import FIXED_SENTENCES
from simtj_evaluation_agent.guard.wording import (
    PREDICTION_WORDING,
    WINNER_WORDING,
    all_locales,
    find_phrases,
    normalize,
    packaged_prediction_document,
)
from simtj_evaluation_agent.testing.fixtures import (
    comparison_fixture,
    complete_comparison_fixture,
)
from simtj_evaluation_agent.testing.generators import (
    accepted_output,
    context_for,
    ledger_for,
)
from simtj_evaluation_agent.tools.ledger import ToolLedger

GLOSSARY_PREDICTIONS = {
    "en-US": [
        "will reduce",
        "will improve",
        "will increase",
        "will cut",
        "causes",
        "caused by",
        "predicts",
        "guarantees",
        "proves",
    ],
    "es-MX": [
        "reducirá",
        "mejorará",
        "aumentará",
        "causa",
        "provocado por",
        "predice",
        "garantiza",
        "demuestra",
    ],
}


def run(ctx, output, ledger=None):
    return guard_report(json.dumps(output), ctx, ledger or ledger_for(ctx.comparison))


def test_happy_path_complete_fixture_is_accepted_and_matches_the_comparison() -> None:
    c = complete_comparison_fixture()
    ctx = context_for(c, "en-US", "reduce_travel_time")
    result = run(ctx, accepted_output(ctx))
    assert result.report is not None and result.reasons == ()
    assert check_report_against_comparison(result.report, c) is None
    assert result.report.numeric_deltas_source == "computed-tool"
    assert {f.outcome for f in result.report.findings} == {"IMPROVED", "REGRESSED"}


def test_incomparable_seed_mismatch_case_is_accepted_without_findings() -> None:
    c = comparison_fixture("incomparable-demand")
    ctx = context_for(c, "es-MX")
    result = run(ctx, accepted_output(ctx))
    assert result.report is not None and not result.report.findings
    assert FIXED_SENTENCES["es-MX"].not_comparable in result.report.narrative


def test_prose_wrapped_output_is_not_json() -> None:
    c = complete_comparison_fixture()
    ctx = context_for(c)
    wrapped = "Here is the report: " + json.dumps(accepted_output(ctx))
    assert guard_report(wrapped, ctx, ledger_for(c)).reasons == ("NOT_JSON",)
    assert guard_report(None, ctx, ledger_for(c)).reasons == ("NOT_JSON",)
    assert guard_report("[1, 2]", ctx, ledger_for(c)).reasons == ("NOT_JSON",)


def test_la_causa_is_flagged_and_reduciran_passes_documenting_r05() -> None:
    assert find_phrases("la causa del retraso", all_locales(PREDICTION_WORDING)) == ["causa"]
    # R-05: "reducirán" (third person plural) is not in the list, so it is not flagged.
    assert find_phrases("los tiempos reducirán", all_locales(PREDICTION_WORDING)) == []


def test_catalog_sentences_pass_both_wording_lists() -> None:
    banned = (*all_locales(PREDICTION_WORDING), *all_locales(WINNER_WORDING))
    for locale, s in FIXED_SENTENCES.items():
        for text in (s.not_comparable, s.synthetic, s.recommendation_prefix, s.demand_kind):
            assert find_phrases(text, banned) == [], (locale, text)


def test_packaged_prediction_list_contains_every_glossary_phrase() -> None:
    document = packaged_prediction_document()
    for locale, phrases in GLOSSARY_PREDICTIONS.items():
        assert set(phrases) <= set(document[locale])
    assert PREDICTION_WORDING["en-US"] == tuple(document["en-US"])


def test_es_mx_report_with_the_en_us_synthetic_sentence_is_missing_its_sentence() -> None:
    c = complete_comparison_fixture()
    ctx = context_for(c, "es-MX")
    out = accepted_output(ctx)
    out["narrative"] = out["narrative"].replace(
        FIXED_SENTENCES["es-MX"].synthetic, FIXED_SENTENCES["en-US"].synthetic
    )
    assert "FIXED_SENTENCE_MISSING" in run(ctx, out).reasons


def test_demand_report_without_the_demand_kind_sentence_is_missing_its_sentence() -> None:
    c = comparison_fixture("incomparable-demand")
    assert c.comparison_kind == "DEMAND"
    ctx = context_for(c, "en-US")
    out = accepted_output(ctx)
    out["narrative"] = out["narrative"].replace(FIXED_SENTENCES["en-US"].demand_kind, "")
    assert "FIXED_SENTENCE_MISSING" in run(ctx, out).reasons


def test_negative_delta_in_the_ledger_allows_the_absolute_value_in_the_narrative() -> None:
    c = complete_comparison_fixture()
    ctx = context_for(c)
    out = accepted_output(ctx)
    out["narrative"] += " Mean travel time fell by 12 seconds."  # delta is -12
    assert run(ctx, out).report is not None
    out["narrative"] += " It also moved by 13 seconds."  # 13 is in no tool result
    assert "UNSOURCED_NUMBER" in run(ctx, out).reasons


def test_model_added_limitation_with_an_unsourced_number_is_rejected() -> None:
    c = complete_comparison_fixture()
    ctx = context_for(c)
    out = accepted_output(ctx)
    out["limitations"] = ["Only 98765.4321 vehicles were considered."]
    assert "UNSOURCED_NUMBER" in run(ctx, out).reasons


def test_empty_ledger_rejects_every_number_but_ids_are_masked() -> None:
    c = complete_comparison_fixture()
    ctx = context_for(c)
    out = accepted_output(ctx)
    out["narrative"] += " See run-baseline0 and v000002 for details."
    assert run(ctx, out).report is not None  # digits inside known IDs are masked
    assert run(ctx, accepted_output(ctx), ToolLedger()).reasons == ("UNSOURCED_NUMBER",)


def test_numeric_tokens_and_normalize_basics() -> None:
    assert numeric_tokens("D-02 moved -12.4 and 7") == [
        Decimal("2"),
        Decimal("-12.4"),
        Decimal("7"),
    ]
    assert numeric_tokens("wins2 and 12.40") == [Decimal("2"), Decimal("12.40")]
    assert Decimal("12.40") == Decimal("12.4")
    assert numeric_tokens("about .5 units") == [Decimal("0.5")]
    assert mask_ids("run-ka12 run-ka1", {"run-ka1", "run-ka12"}).strip() == ""
    assert normalize("  CAUSÁ \u0301 ") == "causa"


def test_findings_are_returned_in_run_then_d02_order() -> None:
    c = complete_comparison_fixture()
    ctx = context_for(c)
    out = accepted_output(ctx)
    out["findings"] = list(reversed(out["findings"]))
    result = run(ctx, out)
    assert result.report is not None
    metrics = [f.metric for f in result.report.findings]
    from simtj_evaluation_agent.contracts import D02_METRICS

    assert metrics == sorted(metrics, key=D02_METRICS.index)
