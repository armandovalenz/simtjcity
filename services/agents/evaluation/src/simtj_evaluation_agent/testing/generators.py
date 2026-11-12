"""Hypothesis generators and builders for tests (test support, not exported).

Python strategies for the comparison contracts do not exist in ``simtj_contracts`` yet (gap A-02,
see ``test_contract_prerequisites.py``), so these live here until contracts-agent ships them. Every
generated value is validated by the real Contract, and sizes are bounded by Contract_Constants.
"""

from typing import Any

from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import (
    BETTER_DIRECTION,
    D02_METRICS,
    GOAL_METRIC,
    MAX_COMPARISON_RUNS,
    METRIC_UNITS,
    ComparisonResult,
    parse_contract,
)
from simtj_evaluation_agent.guard.guard import GuardContext
from simtj_evaluation_agent.guard.sentences import FIXED_SENTENCES
from simtj_evaluation_agent.tools.ledger import ToolLedger
from simtj_evaluation_agent.worker.bundle import EvidenceBundle, RunEvidence
from simtj_evaluation_agent.worker.context import ContextConfig, ReportScope, build_guard_context

CORRELATION_ID = "11111111-2222-3333-4444-555555555555"
CREATED_AT = "2026-10-30T20:00:00.000Z"
LOCALES = ("en-US", "es-MX")
GOALS = (None, *GOAL_METRIC)
_ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789"

# FIELDS that can legitimately differ between two runs (Comparability_Fields).
_MISMATCH_FIELDS = (
    "networkRevisionId",
    "demandRevisionId",
    "seed",
    "durationSeconds",
    "sumoVersion",
)


def _suffix() -> st.SearchStrategy[str]:
    # Starts with a letter so an ID never forms a numeric token by itself in prose.
    return st.text(alphabet=_ALNUM, min_size=1, max_size=6).map(lambda s: "k" + s)


def ids(prefix: str) -> st.SearchStrategy[str]:
    return _suffix().map(lambda s: f"{prefix}-{s}")


def expected_outcome(delta: float, better: str) -> str:
    if delta == 0:
        return "UNCHANGED"
    if (delta < 0 and better == "LOWER") or (delta > 0 and better == "HIGHER"):
        return "IMPROVED"
    return "REGRESSED"


def _half(max_value: int = 20000) -> st.SearchStrategy[float]:
    return st.integers(0, max_value).map(lambda n: n / 2)


@st.composite
def _delta(draw: st.DrawFn, run_id: str, metric: str) -> dict[str, Any]:
    baseline = draw(_half())
    candidate = draw(_half())
    delta = candidate - baseline
    better = BETTER_DIRECTION[metric]
    entry: dict[str, Any] = {
        "candidateRunId": run_id,
        "metric": metric,
        "unit": METRIC_UNITS[metric],
        "baseline": baseline,
        "candidate": candidate,
        "delta": delta,
        "betterDirection": better,
        "outcome": expected_outcome(delta, better),
    }
    if baseline == 0:
        entry["deltaPercent"] = None
        entry["deltaPercentReason"] = "ZERO_BASELINE"
    else:
        entry["deltaPercent"] = (delta / baseline) * 100
    return entry


@st.composite
def comparison_wires(
    draw: st.DrawFn, comparable: bool | None = None, kind: str | None = None
) -> dict[str, Any]:
    """A valid ``ComparisonResult`` wire document."""
    is_comparable = draw(st.booleans()) if comparable is None else comparable
    comparison_kind = draw(st.sampled_from(("STREET_CHANGE", "DEMAND"))) if kind is None else kind
    count = draw(st.integers(1, MAX_COMPARISON_RUNS))
    baseline = draw(ids("run"))
    candidates = draw(
        st.lists(
            ids("run").filter(lambda r: r != baseline), min_size=count, max_size=count, unique=True
        )
    )
    network = draw(ids("net"))
    demand = draw(ids("demand"))
    seed = draw(st.integers(0, 2_147_483_647))
    duration = draw(st.integers(60, 7200))
    provenance = []
    for index, run_id in enumerate([baseline, *candidates]):
        varies = not is_comparable and index > 0
        provenance.append(
            {
                "runId": run_id,
                "role": "BASELINE" if index == 0 else "CANDIDATE",
                "scenarioId": "scn-zonario01",
                "scenarioVersionId": f"v{index + 1:06d}",
                "resultManifestS3Key": f"projects/prj-t/runs/{run_id}/result-manifest.json",
                "metricsKey": f"projects/prj-t/runs/{run_id}/metrics.json",
                "metricsChecksum": "sha256:" + f"{index:064x}",
                "runFingerprint": "sha256:" + f"{index + 100:064x}",
                "networkRevisionId": network,
                "demandRevisionId": draw(ids("demand")) if varies else demand,
                "seed": (seed - 1 if seed > 0 else 1) if varies and index == 1 else seed,
                "durationSeconds": duration,
                "sumoVersion": "1.20.0",
            }
        )
    deltas: list[dict[str, Any]] = []
    mismatches: list[dict[str, Any]] = []
    if is_comparable:
        for run_id in candidates:
            metrics = draw(st.lists(st.sampled_from(D02_METRICS), unique=True, max_size=5))
            for metric in metrics:
                deltas.append(draw(_delta(run_id, metric)))
    else:
        for _ in range(draw(st.integers(1, 3))):
            mismatches.append(
                {
                    "runId": draw(st.sampled_from(candidates)),
                    "field": draw(st.sampled_from(_MISMATCH_FIELDS)),
                    "baselineValue": draw(st.sampled_from(("1.20.0", 42, "net-a"))),
                    "candidateValue": draw(st.sampled_from(("1.21.0", 43, "net-b"))),
                }
            )
    disclosures: list[dict[str, Any]] = []
    for run_id in draw(st.lists(st.sampled_from(candidates), unique=True, max_size=4)):
        n = draw(st.integers(0, 50))
        m = draw(st.integers(0, 50))
        disclosures.append(
            {
                "code": "UNROUTABLE_TRIPS_DIFFER",
                "runId": run_id,
                "baseline": {"requestedTrips": 100, "routedTrips": 100 - n, "unroutableTrips": n},
                "candidate": {"requestedTrips": 100, "routedTrips": 100 - m, "unroutableTrips": m},
            }
        )
    limitations = [{"code": "SINGLE_SEED", "seed": seed}] if draw(st.booleans()) else []
    wire_extra: dict[str, Any] = {}
    if comparison_kind == "DEMAND":
        wire_extra["demandTotals"] = [
            {
                "runId": entry["runId"],
                "demandRevisionId": entry["demandRevisionId"],
                "zoneSetRevisionId": "zones-zonario01",
                "manifestS3Key": f"projects/prj-t/demand/{entry['demandRevisionId']}/manifest.json",
                "manifestChecksum": "sha256:" + f"{200 + i:064x}",
                "odTotalsByVehicleClass": {
                    "passenger": 500,
                    "taxi": 40,
                    "motorcycle": 30,
                    "delivery": 20,
                    "truck": 10,
                    "trailer": 5,
                    "coach": 3,
                    "bicycle": 60,
                },
            }
            for i, entry in enumerate(provenance)
        ]
    return {
        **wire_extra,
        "schemaVersion": "1.0.0",
        "comparisonId": draw(ids("cmp")),
        "projectId": "prj-tijuana",
        "comparisonKind": comparison_kind,
        "baselineRunId": baseline,
        "comparisonRunIds": candidates,
        "comparable": is_comparable,
        "mismatches": mismatches,
        "deltas": deltas,
        "disclosures": disclosures,
        "limitations": limitations,
        "provenance": provenance,
        "labels": ["SIMULATED", "SYNTHETIC_DEMAND"],
        "correlationId": CORRELATION_ID,
        "createdAt": CREATED_AT,
    }


def parse_comparison(wire: dict[str, Any]) -> ComparisonResult:
    result = parse_contract("ComparisonResult", wire)
    assert result.ok, result.issues
    return result.value  # type: ignore[return-value]


def comparisons(
    comparable: bool | None = None, kind: str | None = None
) -> st.SearchStrategy[ComparisonResult]:
    return comparison_wires(comparable, kind).map(parse_comparison)


def bundle_for(c: ComparisonResult) -> EvidenceBundle:
    runs = tuple(
        RunEvidence(
            run_id=entry.run_id,
            status="SUCCEEDED",
            manifest={"runId": entry.run_id, "scenarioVersionId": entry.scenario_version_id},
        )
        for entry in c.provenance
    )
    return EvidenceBundle(comparison=c, runs=runs)


def context_for(
    c: ComparisonResult, locale: str = "en-US", goal: str | None = None
) -> GuardContext:
    scope = ReportScope(
        report_id="rep-ktest",
        project_id=c.project_id,
        goal=goal,
        locale=locale,
        correlation_id=CORRELATION_ID,
        created_at=CREATED_AT,
    )
    config = ContextConfig(
        model_id="FAKE-model-id", prompt_version="prompt-test", tool_set_version="tools-test"
    )
    return build_guard_context(scope, bundle_for(c), config)


def ledger_for(c: ComparisonResult) -> ToolLedger:
    """A ledger as if ``get_comparison_result`` returned the stored result (FAKE, test only)."""
    from simtj_evaluation_agent.tools.shaping import comparison_payload

    ledger = ToolLedger()
    ledger.record_result("get_comparison_result", comparison_payload(c))
    return ledger


def finding_wire(delta: Any, baseline_run_id: str) -> dict[str, Any]:
    return {
        "metric": delta.metric,
        "candidateRunId": delta.candidate_run_id,
        "baseline": delta.baseline,
        "candidate": delta.candidate,
        "delta": delta.delta,
        "unit": delta.unit,
        "outcome": delta.outcome,
        "evidenceRunIds": [baseline_run_id, delta.candidate_run_id],
    }


def accepted_output(ctx: GuardContext, include_unchanged: bool = False) -> dict[str, Any]:
    """A SYNTHETIC model output (FAKE, test only) that the guard must accept unchanged.

    It copies every IMPROVED and REGRESSED delta, names each REGRESSED metric, uses only numbers
    from the comparison, and contains the Report_Locale's fixed sentences.
    """
    c = ctx.comparison
    s = FIXED_SENTENCES[ctx.locale]
    parts = [s.synthetic]
    findings: list[dict[str, Any]] = []
    if not c.comparable:
        parts.append(s.not_comparable)
    else:
        for d in c.deltas:
            if d.outcome != "UNCHANGED" or include_unchanged:
                findings.append(finding_wire(d, c.baseline_run_id))
        regressed = sorted({d.metric for d in c.deltas if d.outcome == "REGRESSED"})
        for metric in regressed:
            parts.append(f"The metric {metric} regressed.")
        outcomes = {d.outcome for d in c.deltas}
        if "IMPROVED" in outcomes and "REGRESSED" in outcomes:
            parts.append(f"Some metrics improved while others regressed, a {s.trade_off_term}.")
        for d in c.deltas[:2]:
            parts.append(f"{d.metric} changed by {d.delta} {d.unit}.")
    if c.comparison_kind == "DEMAND":
        parts.append(s.demand_kind)
    goal_text = GOAL_METRIC[ctx.goal] if ctx.goal else "the compared metrics"
    return {
        "findings": findings,
        "narrative": " ".join(parts),
        "caveats": ["Demand is synthetic, so every result here is simulated."],
        "recommendation": f"{s.recommendation_prefix}rerun with more seeds and watch {goal_text}.",
    }
