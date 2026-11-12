"""Steps 4 to 6 of the Output_Guard: comparability, Findings and report-wide checks."""

from typing import TYPE_CHECKING, Any

from simtj_evaluation_agent.contracts import GOAL_METRIC, EvaluationReport, present
from simtj_evaluation_agent.guard.findings import check_findings
from simtj_evaluation_agent.guard.guard import GuardContext
from simtj_evaluation_agent.guard.numeric import disallowed_numeric_tokens
from simtj_evaluation_agent.guard.sentences import FIXED_SENTENCES
from simtj_evaluation_agent.guard.wording import (
    PREDICTION_WORDING,
    WINNER_WORDING,
    all_locales,
    find_phrases,
)

if TYPE_CHECKING:
    from simtj_evaluation_agent.guard.guard import _Collector


def scanned_texts(report: EvaluationReport, ctx: GuardContext) -> list[str]:
    """``narrative``, each caveat, ``recommendation`` and model-added limitations (EA-11)."""
    required = set(ctx.required_limitations)
    texts = [report.narrative]
    texts.extend(present(report.caveats) or [])
    if present(report.recommendation):
        texts.append(report.recommendation)
    texts.extend(x for x in report.limitations if x not in required)
    return texts


def run_report_checks(
    report: EvaluationReport, ctx: GuardContext, ledger: Any, collector: "_Collector"
) -> None:
    sentences = FIXED_SENTENCES[ctx.locale]
    c = ctx.comparison
    narrative = report.narrative
    texts = scanned_texts(report, ctx)
    # 4. Incomparable.
    if not c.comparable:
        if report.findings:
            collector.add("FINDINGS_ON_INCOMPARABLE")
        if sentences.not_comparable not in narrative:
            collector.add("FIXED_SENTENCE_MISSING")
        winner_phrases = all_locales(WINNER_WORDING)
        if any(find_phrases(text, winner_phrases) for text in texts):
            collector.add("WINNER_CLAIM_ON_INCOMPARABLE")
    # 5. Findings (comparable only).
    else:
        check_findings(report, c, narrative, sentences.trade_off_term, collector)
    # 6. Report-wide.
    if sentences.synthetic not in narrative:
        collector.add("FIXED_SENTENCE_MISSING")
    recommendation = present(report.recommendation) or ""
    if not recommendation.startswith(sentences.recommendation_prefix):
        collector.add("FIXED_SENTENCE_MISSING")
    if c.comparison_kind == "DEMAND" and sentences.demand_kind not in narrative:
        collector.add("FIXED_SENTENCE_MISSING")
    if not present(report.caveats):
        collector.add("CAVEATS_MISSING")
    if ctx.goal is not None and GOAL_METRIC[ctx.goal] not in recommendation:
        collector.add("GOAL_METRIC_NOT_NAMED")
    prediction_phrases = all_locales(PREDICTION_WORDING)
    if any(find_phrases(text, prediction_phrases) for text in texts):
        collector.add("PREDICTIVE_CLAIM")
    if disallowed_numeric_tokens(texts, ledger, ctx):
        collector.add("UNSOURCED_NUMBER")
    required = list(ctx.required_limitations)
    if list(report.limitations[: len(required)]) != required:
        collector.add("LIMITATIONS_EDITED")
