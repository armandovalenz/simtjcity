"""Feature: ai-evaluation-agent, Property 11: Altered Findings and unsourced numbers are
rejected.

Validates: Requirements 3.8, 3.1, 3.3, 3.4, 3.5, 3.6, 3.7

Feature: ai-evaluation-agent, Property 12: Exact copies are accepted unchanged.

Validates: Requirements 3.9

Mutations that break the Contract's own RF-06 couplings (a lone ``unit`` or ``outcome`` change, a
``delta`` that no longer equals ``candidate - baseline``) are rejected earlier as ``SCHEMA``: the
design orders the schema step before the Findings step. The mutations below keep RF-06 intact so
that the Findings check itself is what rejects them.
"""

import json
from typing import Any

from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import (
    BETTER_DIRECTION,
    D02_METRICS,
    METRIC_UNITS,
    check_report_against_comparison,
)
from simtj_evaluation_agent.guard.guard import guard_report
from simtj_evaluation_agent.testing.generators import (
    GOALS,
    LOCALES,
    accepted_output,
    comparisons,
    context_for,
    expected_outcome,
    ledger_for,
)

_UNSOURCED = st.integers(1_000_000, 9_999_999).map(lambda n: f"{n}.{n % 9000 + 1000:04d}")


def _comparable_with_findings() -> st.SearchStrategy[Any]:
    return comparisons(comparable=True).filter(
        lambda c: any(d.outcome != "UNCHANGED" for d in c.deltas)
    )


@given(
    _comparable_with_findings(),
    st.sampled_from(LOCALES),
    st.sampled_from(GOALS),
    st.sampled_from(
        [
            "shift_values",
            "raise_candidate_and_delta",
            "extra_finding",
            "reorder_evidence",
            "extend_evidence",
            "shorten_evidence",
            "unsourced_number",
        ]
    ),
    st.data(),
)
def test_property_11_altered_findings_and_unsourced_numbers_are_rejected(
    c: Any, locale: str, goal: str | None, mutation: str, data: st.DataObject
) -> None:
    ctx = context_for(c, locale, goal)
    output = accepted_output(ctx)
    findings = output["findings"]
    assume(findings)
    index = data.draw(st.integers(0, len(findings) - 1))
    target = findings[index]
    reasons: set[str]
    if mutation == "shift_values":
        target["baseline"] += 1.0
        target["candidate"] += 1.0
        reasons = {"REPORT_COMPARISON_MISMATCH"}
    elif mutation == "raise_candidate_and_delta":
        target["candidate"] += 1.0
        target["delta"] += 1.0
        target["outcome"] = expected_outcome(target["delta"], BETTER_DIRECTION[target["metric"]])
        reasons = {"REPORT_COMPARISON_MISMATCH"}
    elif mutation == "extra_finding":
        present = {(d.candidate_run_id, d.metric) for d in c.deltas}
        missing = [
            (run, metric)
            for run in c.comparison_run_ids
            for metric in D02_METRICS
            if (run, metric) not in present
        ]
        assume(missing)
        run, metric = data.draw(st.sampled_from(missing))
        findings.append(
            {
                "metric": metric,
                "candidateRunId": run,
                "baseline": 1.0,
                "candidate": 3.0,
                "delta": 2.0,
                "unit": METRIC_UNITS[metric],
                "outcome": expected_outcome(2.0, BETTER_DIRECTION[metric]),
                "evidenceRunIds": [c.baseline_run_id, run],
            }
        )
        reasons = {"FINDING_NOT_IN_COMPARISON"}
    elif mutation == "reorder_evidence":
        target["evidenceRunIds"] = list(reversed(target["evidenceRunIds"]))
        reasons = {"EVIDENCE_RUN_IDS_MISMATCH"}
    elif mutation == "extend_evidence":
        target["evidenceRunIds"] = [*target["evidenceRunIds"], "run-kextra"]
        reasons = {"EVIDENCE_RUN_IDS_MISMATCH"}
    elif mutation == "shorten_evidence":
        target["evidenceRunIds"] = target["evidenceRunIds"][:1]
        reasons = {"SCHEMA"}  # fewer than two run IDs breaks the Contract bound
    else:
        field = data.draw(st.sampled_from(["narrative", "caveats", "recommendation"]))
        number = data.draw(_UNSOURCED)
        if field == "narrative":
            output["narrative"] += f" It changed by {number} overall."
        elif field == "caveats":
            output["caveats"] = [f"{output['caveats'][0]} Roughly {number}."]
        else:
            output["recommendation"] += f" Aim for {number}."
        reasons = {"UNSOURCED_NUMBER"}
    result = guard_report(json.dumps(output), ctx, ledger_for(c))
    assert result.report is None
    assert reasons <= set(result.reasons), (mutation, result.reasons)
    if mutation in ("shift_values", "raise_candidate_and_delta"):
        assert result.detail is not None
        assert (result.detail.candidate_run_id, result.detail.metric) == (
            target["candidateRunId"],
            target["metric"],
        )


@given(
    comparisons(comparable=True),
    st.sampled_from(LOCALES),
    st.sampled_from(GOALS),
    st.booleans(),
    st.data(),
)
def test_property_12_exact_copies_are_accepted_unchanged(
    c: Any, locale: str, goal: str | None, with_unchanged: bool, data: st.DataObject
) -> None:
    ctx = context_for(c, locale, goal)
    output = accepted_output(ctx, include_unchanged=with_unchanged)
    output["findings"] = data.draw(st.permutations(output["findings"]))
    result = guard_report(json.dumps(output), ctx, ledger_for(c))
    assert result.report is not None, (result.reasons, result.detail)
    by_key = {(d.candidate_run_id, d.metric): d for d in c.deltas}
    for finding in result.report.findings:
        delta = by_key[(finding.candidate_run_id, finding.metric)]
        assert finding.baseline == delta.baseline
        assert finding.candidate == delta.candidate
        assert finding.delta == delta.delta
        assert finding.unit == delta.unit
        assert finding.outcome == delta.outcome
        assert list(finding.evidence_run_ids) == [c.baseline_run_id, finding.candidate_run_id]
    assert check_report_against_comparison(result.report, c) is None
