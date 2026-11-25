"""Gate G5 evidence (task 14.11, Requirements 3.3, 3.5, 3.7, 7.3, 15.3).

recorded model, not a live model. This proves, against in-memory FAKES and the Fixture_Api, that a
stored report cites only computed deltas with evidence run IDs from the comparison. It does not
prove anything about a live Bedrock model or a deployed environment.
"""

import hashlib
from typing import Any

import pytest

from simtj_evaluation_agent.contracts import load_json, parse_contract, to_wire
from simtj_evaluation_agent.guard.numeric import (
    disallowed_numeric_tokens,
    mask_ids,
    numeric_tokens,
    tool_value_set,
)
from simtj_evaluation_agent.testing.eval_support import run_case
from simtj_evaluation_agent.testing.generators import context_for

FIXED_CORRELATION = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"
G5_CASES = ("comparable-en-us", "mixed-en-us")


@pytest.mark.parametrize("case_id", [pytest.param(c, id=f"recorded-model::{c}") for c in G5_CASES])
def test_g5_the_stored_report_cites_only_computed_deltas_with_evidence_run_ids(
    case_id: str, capsys: pytest.CaptureFixture[str]
) -> None:
    run = run_case(case_id, correlation_id=FIXED_CORRELATION)
    item = run.item()
    assert item["status"] == "SUCCEEDED"
    stored = run.world.artifacts.objects[item["resultS3Key"]]  # the bytes in the fake bucket
    report = load_json(stored)
    comparison = parse_contract("ComparisonResult", run.world.case["comparison"]).value
    provenance = {p.run_id for p in comparison.provenance}
    deltas: dict[tuple[str, str], Any] = {
        (d.candidate_run_id, d.metric): d for d in comparison.deltas
    }
    assert report["findings"]
    for finding in report["findings"]:
        delta = deltas[(finding["candidateRunId"], finding["metric"])]
        assert (finding["baseline"], finding["candidate"], finding["delta"]) == (
            delta.baseline,
            delta.candidate,
            delta.delta,
        )
        assert (finding["unit"], finding["outcome"]) == (delta.unit, delta.outcome)
        assert finding["evidenceRunIds"] == [comparison.baseline_run_id, finding["candidateRunId"]]
        assert set(finding["evidenceRunIds"]) <= provenance
    assert report["numericDeltasRef"] == comparison.comparison_id
    assert report["numericDeltasSource"] == "computed-tool"
    assert report["correlationId"] == FIXED_CORRELATION
    # Every number in the prose is a number a tool returned, or part of an ID.
    ctx = context_for(comparison, run.case["request"]["locale"], run.case["request"]["goal"])
    ledger = run.runtime.responses[-1].tool_ledger
    texts = [report["narrative"], *report["caveats"], report["recommendation"]]
    assert disallowed_numeric_tokens(texts, ledger, ctx) == []
    allowed = tool_value_set(ledger, ctx)
    for text in texts:
        assert set(numeric_tokens(mask_ids(text, ctx.id_strings))) <= allowed
    assert item["resultChecksum"] == "sha256:" + hashlib.sha256(stored).hexdigest()
    assert to_wire(parse_contract("EvaluationReport", report).value) == report
    with capsys.disabled():
        print(
            f"\nG5 [{case_id}] report {report['reportId']} comparison {comparison.comparison_id} "
            f"evidence runs {sorted({r for f in report['findings'] for r in f['evidenceRunIds']})}"
            " -- recorded model, not a live model"
        )
