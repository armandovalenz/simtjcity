"""The Output_Guard (tasks 4.4 and 6.8, Requirements 2 to 5, 14, 18).

Deterministic and pure. It decides whether raw model output becomes an ``EvaluationReport``.
It overwrites server-owned fields from the context, copies no number the comparison does not
hold, and REJECTS instead of repairing (EA-18). The guard never edits model text or a model number.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Literal, NamedTuple

from simtj_evaluation_agent.contracts import (
    ComparisonResult,
    EvaluationReport,
    load_json,
    parse_contract,
    to_wire,
)

GUARD_REASONS: tuple[str, ...] = (
    "NOT_JSON",
    "SCHEMA",
    "FINDINGS_ON_INCOMPARABLE",
    "WINNER_CLAIM_ON_INCOMPARABLE",
    "DUPLICATE_FINDING",
    "FINDING_NOT_IN_COMPARISON",
    "REPORT_COMPARISON_MISMATCH",
    "EVIDENCE_RUN_IDS_MISMATCH",
    "REGRESSION_OMITTED",
    "IMPROVEMENT_OMITTED",
    "REGRESSION_NOT_NAMED",
    "TRADE_OFF_MISSING",
    "FIXED_SENTENCE_MISSING",
    "CAVEATS_MISSING",
    "GOAL_METRIC_NOT_NAMED",
    "PREDICTIVE_CLAIM",
    "UNSOURCED_NUMBER",
    "LIMITATIONS_EDITED",
    "UNRESOLVED_TARGET",
)
GuardReason = Literal[
    "NOT_JSON",
    "SCHEMA",
    "FINDINGS_ON_INCOMPARABLE",
    "WINNER_CLAIM_ON_INCOMPARABLE",
    "DUPLICATE_FINDING",
    "FINDING_NOT_IN_COMPARISON",
    "REPORT_COMPARISON_MISMATCH",
    "EVIDENCE_RUN_IDS_MISMATCH",
    "REGRESSION_OMITTED",
    "IMPROVEMENT_OMITTED",
    "REGRESSION_NOT_NAMED",
    "TRADE_OFF_MISSING",
    "FIXED_SENTENCE_MISSING",
    "CAVEATS_MISSING",
    "GOAL_METRIC_NOT_NAMED",
    "PREDICTIVE_CLAIM",
    "UNSOURCED_NUMBER",
    "LIMITATIONS_EDITED",
    "UNRESOLVED_TARGET",
]


@dataclass(frozen=True)
class GuardContext:
    """Everything the guard needs, built by the worker from its own evidence."""

    report_id: str
    project_id: str
    comparison: ComparisonResult
    goal: str | None
    locale: str
    correlation_id: str
    created_at: str
    scenario_version_ids: tuple[tuple[str, str], ...]  # (runId, scenarioVersionId), run order
    comparability_notes: tuple[str, ...]
    required_limitations: tuple[str, ...]
    id_strings: frozenset[str]
    context_values: frozenset[Decimal]
    model_id: str
    prompt_version: str
    tool_set_version: str


@dataclass(frozen=True)
class GuardDetail:
    """The first differing Finding, or the first missing ``(candidateRunId, metric)``."""

    reason: str
    finding_index: int | None = None
    candidate_run_id: str | None = None
    metric: str | None = None


class GuardResult(NamedTuple):
    report: EvaluationReport | None  # None: the attempt is rejected
    reasons: tuple[str, ...]  # fixed order, de-duplicated
    detail: GuardDetail | None


class GuardInvariantError(RuntimeError):
    """A condition the overlay makes impossible (3.6). It signals a bug, never bad model output."""


@dataclass
class _Collector:
    reasons: set[str] = field(default_factory=set)
    detail: GuardDetail | None = None

    def add(self, reason: str, detail: GuardDetail | None = None) -> None:
        self.reasons.add(reason)
        if detail is not None and self.detail is None:
            self.detail = detail

    def ordered(self) -> tuple[str, ...]:
        return tuple(r for r in GUARD_REASONS if r in self.reasons)


def _rejected(collector: _Collector) -> GuardResult:
    return GuardResult(None, collector.ordered(), collector.detail)


def guard_report(raw_output: str | None, ctx: GuardContext, ledger: Any) -> GuardResult:
    """Run steps 1 to 7 of the Output_Guard. Steps 1 to 3 stop at the first failure."""
    from simtj_evaluation_agent.guard.checks import run_report_checks
    from simtj_evaluation_agent.guard.findings import order_findings
    from simtj_evaluation_agent.guard.overlay import overlay

    collector = _Collector()
    # 1. Parse.
    if raw_output is None:
        collector.add("NOT_JSON")
        return _rejected(collector)
    try:
        document = load_json(raw_output)
    except ValueError:
        document = None
    if not isinstance(document, dict):
        collector.add("NOT_JSON")
        return _rejected(collector)
    # 2. Overlay, 3. Schema.
    parsed = parse_contract("EvaluationReport", overlay(document, ctx))
    if not parsed.ok:
        collector.add("SCHEMA")
        # RF-13 makes Findings on an incomparable comparison a schema failure. The product rule
        # (2.4) is named as well, so the reason the user-facing log shows is the real one.
        if not ctx.comparison.comparable and document.get("findings"):
            collector.add("FINDINGS_ON_INCOMPARABLE")
        return _rejected(collector)
    report: EvaluationReport = parsed.value  # type: ignore[assignment]
    # 4 to 6. Collect every failing reason.
    run_report_checks(report, ctx, ledger, collector)
    if collector.reasons:
        return _rejected(collector)
    # 7. Order the Findings. No value is edited.
    ordered = order_findings(report.findings, ctx.comparison)
    report = report.model_copy(update={"findings": ordered})
    return GuardResult(report, (), None)


def report_wire(report: EvaluationReport) -> Mapping[str, Any]:
    return to_wire(report)
