"""Unit tests for the Insufficient_Data_Check and evidence consistency (tasks 4.5, 6.x, 8.10).

FIXTURE-based: the committed contract fixtures, never a real run.
"""

from typing import Any

from simtj_evaluation_agent.contracts import present
from simtj_evaluation_agent.testing.fixtures import bundle_fixture, comparison_fixture
from simtj_evaluation_agent.worker.bundle import EvidenceBundle, RunEvidence
from simtj_evaluation_agent.worker.consistency import (
    check_evidence_consistency,
    comparison_core_size,
)
from simtj_evaluation_agent.worker.insufficient import insufficient_data_check


def _replace(bundle: EvidenceBundle, run_id: str, **changes: Any) -> EvidenceBundle:
    runs = tuple(r.model_copy(update=changes) if r.run_id == run_id else r for r in bundle.runs)
    return bundle.model_copy(update={"runs": runs})


def _reasons(bundle: EvidenceBundle) -> list[tuple[str, str, str | None]]:
    return [(i.run_id, i.reason, present(i.status)) for i in insufficient_data_check(bundle)]


def test_complete_fixture_has_no_insufficient_runs() -> None:
    bundle = bundle_fixture()
    assert insufficient_data_check(bundle) == ()
    assert check_evidence_consistency(bundle) is None


def test_one_failed_run_gives_one_run_not_succeeded_entry_with_status() -> None:
    bundle = _replace(bundle_fixture(), "run-candidate0", status="FAILED")
    assert _reasons(bundle) == [("run-candidate0", "RUN_NOT_SUCCEEDED", "FAILED")]


def test_conflict_from_results_is_run_not_succeeded() -> None:
    bundle = _replace(bundle_fixture(), "run-baseline0", results_kind="CONFLICT", manifest=None)
    assert _reasons(bundle)[0][:2] == ("run-baseline0", "RUN_NOT_SUCCEEDED")


def test_missing_manifest_and_invalid_manifest_and_checksum_failures() -> None:
    missing = _replace(bundle_fixture(), "run-baseline0", results_kind="NOT_FOUND", manifest=None)
    assert _reasons(missing)[0][:2] == ("run-baseline0", "MANIFEST_MISSING")
    broken = bundle_fixture().run_evidence("run-baseline0")
    assert broken is not None and broken.manifest is not None
    bad_contract = _replace(
        bundle_fixture(), "run-baseline0", manifest={**broken.manifest, "unexpected": 1}
    )
    assert _reasons(bad_contract)[0][:2] == ("run-baseline0", "MANIFEST_INVALID")
    run_read_failure = _replace(bundle_fixture(), "run-baseline0", results_kind="CHECKSUM_FAILURE")
    assert _reasons(run_read_failure)[0][:2] == ("run-baseline0", "MANIFEST_INVALID")


def test_metrics_checksum_mismatch_is_manifest_invalid() -> None:
    bundle = _replace(bundle_fixture(), "run-candidate0", metrics_bytes=b"tampered")
    assert _reasons(bundle) == [("run-candidate0", "MANIFEST_INVALID", None)]
    absent = _replace(bundle_fixture(), "run-candidate0", metrics_bytes=None)
    assert _reasons(absent)[0][:2] == ("run-candidate0", "MANIFEST_INVALID")


def test_metric_missing_lists_each_missing_d02_metric_in_order_for_comparable_results() -> None:
    c = comparison_fixture()  # holds two of the five D-02 metrics
    assert c.comparable and len(c.deltas) == 2
    result = insufficient_data_check(bundle_fixture(c))
    assert [(i.run_id, i.reason, i.metric) for i in result] == [
        ("run-candidate0", "METRIC_MISSING", "meanWaitingTimeSeconds"),
        ("run-candidate0", "METRIC_MISSING", "totalDelaySeconds"),
        ("run-candidate0", "METRIC_MISSING", "meanStopCount"),
    ]


def test_a_run_with_a_run_level_reason_is_not_also_listed_for_missing_metrics() -> None:
    bundle = _replace(bundle_fixture(comparison_fixture()), "run-candidate0", status="FAILED")
    assert [(i.run_id, i.reason) for i in insufficient_data_check(bundle)] == [
        ("run-candidate0", "RUN_NOT_SUCCEEDED")
    ]


def test_incomparable_result_never_yields_metric_missing() -> None:
    incomparable = comparison_fixture("incomparable-demand")
    assert not incomparable.comparable
    reasons = {i.reason for i in insufficient_data_check(bundle_fixture(incomparable))}
    assert "METRIC_MISSING" not in reasons


def test_seed_mismatch_between_manifest_and_provenance_names_run_and_field() -> None:
    bundle = bundle_fixture()
    run = bundle.run_evidence("run-candidate0")
    assert run is not None and run.manifest is not None
    changed = _replace(bundle, "run-candidate0", manifest={**run.manifest, "seed": 43})
    mismatch = check_evidence_consistency(changed)
    assert mismatch is not None and (mismatch.run_id, mismatch.field) == ("run-candidate0", "seed")


def test_manifest_run_id_set_must_equal_baseline_plus_candidates() -> None:
    bundle = bundle_fixture()
    dropped = bundle.model_copy(update={"runs": bundle.runs[:1]})
    mismatch = check_evidence_consistency(dropped)
    assert mismatch is not None and mismatch.field == "runId"


def test_comparison_core_size_counts_only_deltas_and_mismatches() -> None:
    c = comparison_fixture()
    assert 0 < comparison_core_size(c) < 2_000
    assert comparison_core_size(comparison_fixture("incomparable-demand")) > 0


def test_run_evidence_helper_is_none_for_unknown_run() -> None:
    assert bundle_fixture().run_evidence("run-unknown") is None
    assert isinstance(bundle_fixture().runs[0], RunEvidence)
