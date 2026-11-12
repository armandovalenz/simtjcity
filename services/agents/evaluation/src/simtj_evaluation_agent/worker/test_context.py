"""Unit tests for comparability notes, required limitations and the guard context (task 4.5)."""

from simtj_evaluation_agent.contracts import SYNTHETIC_DEMAND_LIMITATION
from simtj_evaluation_agent.guard.limitations import required_limitations
from simtj_evaluation_agent.testing.fixtures import (
    bundle_fixture,
    comparison_fixture,
    complete_comparison_fixture,
)
from simtj_evaluation_agent.worker.context import (
    ContextConfig,
    ReportScope,
    build_guard_context,
    comparability_notes,
)

SCOPE = ReportScope(
    report_id="rep-kfixture",
    project_id="prj-tijuana",
    goal="reduce_travel_time",
    locale="es-MX",
    correlation_id="11111111-2222-3333-4444-555555555555",
    created_at="2026-10-30T20:00:00.000Z",
)
CONFIG = ContextConfig(model_id="FAKE-model", prompt_version="p1", tool_set_version="t1")


def test_comparable_result_has_no_notes() -> None:
    assert comparability_notes(complete_comparison_fixture()) == ()


def test_seed_mismatch_gives_the_exact_2_3_note() -> None:
    wire = {"field": "seed", "runId": "run-candidate0", "baselineValue": 42, "candidateValue": 43}
    from simtj_evaluation_agent.contracts import parse_contract
    from simtj_evaluation_agent.testing.fixtures import load_wire

    doc = load_wire("comparison-result", "incomparable-demand")
    doc["mismatches"] = [wire]
    c = parse_contract("ComparisonResult", doc).value
    assert comparability_notes(c) == (
        "Not comparable: seed differs for run run-candidate0 (baseline 42, candidate 43).",
    )


def test_two_runs_sharing_a_demand_revision_give_one_id_in_the_synthetic_entry() -> None:
    c = complete_comparison_fixture()
    assert required_limitations(c)[0] == f"{SYNTHETIC_DEMAND_LIMITATION} (demand-rush01)"


def test_unroutable_disclosure_gives_the_exact_14_5_sentence() -> None:
    c = comparison_fixture("incomparable-demand")
    assert (
        "Trips that could not be routed: baseline 20, candidate 50 for run run-candidate0. "
        "Metrics cover routed trips only." in required_limitations(c)
    )
    assert required_limitations(c)[0].endswith("(demand-rush01, demand-rush02)")


def test_single_seed_limitation_does_not_add_a_second_copy() -> None:
    c = complete_comparison_fixture()
    texts = required_limitations(c)
    assert sum("Each run uses one seed" in t for t in texts) == 1
    assert texts[1] == "Each run uses one seed (42); differences may reflect random variation."
    assert texts[2] == "Results apply only to network revision net-zonario01 of this study area."


def test_guard_context_takes_scenario_versions_from_the_manifests() -> None:
    ctx = build_guard_context(SCOPE, bundle_fixture(), CONFIG)
    assert ctx.scenario_version_ids == (("run-baseline0", "v000001"), ("run-candidate0", "v000002"))
    assert ctx.locale == "es-MX" and ctx.goal == "reduce_travel_time"
    assert {"cmp-zonario01", "run-baseline0", "net-zonario01", "rep-kfixture"} <= ctx.id_strings
    assert ctx.required_limitations == required_limitations(ctx.comparison)
