"""Finding checks against the Delta_Entry items of the ComparisonResult (task 6.7).

A Finding is a copy of a Delta_Entry. The guard compares and never edits.
"""

from collections.abc import Sequence
from typing import TYPE_CHECKING

from simtj_evaluation_agent.contracts import (
    D02_METRICS,
    ComparisonResult,
    EvaluationReport,
    check_report_against_comparison,
)
from simtj_evaluation_agent.guard.guard import GuardDetail, GuardInvariantError
from simtj_evaluation_agent.guard.wording import find_phrases

if TYPE_CHECKING:
    from simtj_evaluation_agent.guard.guard import _Collector


def _key(item: object) -> tuple[str, str]:
    return (item.candidate_run_id, item.metric)  # type: ignore[attr-defined]


def _detail(reason: str, index: int | None, key: tuple[str, str]) -> GuardDetail:
    return GuardDetail(reason, index, key[0], key[1])


def check_findings(
    report: EvaluationReport,
    c: ComparisonResult,
    narrative: str,
    trade_off_term: str,
    collector: "_Collector",
) -> None:
    """Steps 5: only for a comparable comparison."""
    index = {_key(d): d for d in c.deltas}
    seen: set[tuple[str, str]] = set()
    for position, finding in enumerate(report.findings):
        key = _key(finding)
        if key in seen:
            collector.add("DUPLICATE_FINDING", _detail("DUPLICATE_FINDING", position, key))
        seen.add(key)
        delta = index.get(key)
        if delta is None:
            collector.add(
                "FINDING_NOT_IN_COMPARISON", _detail("FINDING_NOT_IN_COMPARISON", position, key)
            )
            continue
        same = (
            finding.baseline == delta.baseline
            and finding.candidate == delta.candidate
            and finding.delta == delta.delta
            and finding.unit == delta.unit
            and finding.outcome == delta.outcome
        )
        if not same:
            collector.add(
                "REPORT_COMPARISON_MISMATCH", _detail("REPORT_COMPARISON_MISMATCH", position, key)
            )
        if list(finding.evidence_run_ids) != [c.baseline_run_id, finding.candidate_run_id]:
            collector.add(
                "EVIDENCE_RUN_IDS_MISMATCH", _detail("EVIDENCE_RUN_IDS_MISMATCH", position, key)
            )
    mismatch = check_report_against_comparison(report, c)
    if mismatch is not None:
        if mismatch.reason in ("COMPARISON_ID", "COMPARISON_KIND", "COMPARABLE"):
            raise GuardInvariantError(f"overlay left {mismatch.reason} inconsistent")
        mapped = (
            "FINDING_NOT_IN_COMPARISON"
            if mismatch.reason == "FINDING_NOT_IN_COMPARISON"
            else "REPORT_COMPARISON_MISMATCH"
        )
        collector.add(mapped)
    outcomes = {d.outcome for d in c.deltas}
    for delta in c.deltas:
        if delta.outcome == "REGRESSED" and _key(delta) not in seen:
            collector.add("REGRESSION_OMITTED", _detail("REGRESSION_OMITTED", None, _key(delta)))
        if delta.outcome == "IMPROVED" and _key(delta) not in seen:
            collector.add("IMPROVEMENT_OMITTED", _detail("IMPROVEMENT_OMITTED", None, _key(delta)))
    regressed_metrics = {d.metric for d in c.deltas if d.outcome == "REGRESSED"}
    if any(metric not in narrative for metric in regressed_metrics):
        collector.add("REGRESSION_NOT_NAMED")
    if "IMPROVED" in outcomes and "REGRESSED" in outcomes:
        if not find_phrases(narrative, [trade_off_term]):
            collector.add("TRADE_OFF_MISSING")


def order_findings(findings: Sequence[object], c: ComparisonResult) -> list[object]:
    """Sort by ``comparisonRunIds`` position, then ``D02_METRICS`` (outcome plays no part)."""
    run_rank = {run_id: i for i, run_id in enumerate(c.comparison_run_ids)}
    metric_rank = {metric: i for i, metric in enumerate(D02_METRICS)}
    return sorted(
        findings,
        key=lambda f: (
            run_rank.get(f.candidate_run_id, len(run_rank)),  # type: ignore[attr-defined]
            metric_rank.get(f.metric, len(metric_rank)),  # type: ignore[attr-defined]
        ),
    )
