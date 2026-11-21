"""Prerequisite test (task 1.3): every contract this spec needs must exist in ``simtj_contracts``.

KNOWN BLOCKER, FAILING BY DESIGN: this is the only test allowed to fail until ``contracts-agent``
lands the names listed in ``EXPECTED_GAPS`` and the shared fixtures. Each failure names the gap ID.
Nothing here is weakened or skipped: when the contract lands the test passes unchanged.

Where the Python contracts use a different but equivalent public name, the equivalent is accepted
and listed in ``ACCEPTED_EQUIVALENTS`` so the substitution is visible and reviewable.
"""

import importlib
from pathlib import Path

import pytest
import simtj_contracts

FIXTURES = Path(simtj_contracts.__file__).resolve().parents[3] / "fixtures"

LOOKUP_MODULES = (
    "simtj_contracts",
    "simtj_contracts.models",
    "simtj_contracts.authz",
    "simtj_contracts.keys",
    "simtj_contracts._generated.models",
    "simtj_contracts._generated.constants",
)

# (required name, gap ID). Names the TypeScript-side spec uses, in Python spelling.
REQUIRED: tuple[tuple[str, str], ...] = (
    # EvaluationReport and request contracts (A-02, A-17, A-19)
    ("EvaluationReport", "A-02"),
    ("EvaluationFinding", "A-02"),
    ("CreateEvaluationRequest", "A-02"),
    ("EVALUATION_REQUEST_STATUSES", "A-02"),
    ("EvaluationRequestAccepted", "A-02"),
    ("EvaluationRequestView", "A-02"),
    ("InsufficientRun", "A-02"),
    ("EvaluationReportSummary", "A-16"),
    ("EvaluationReportList", "A-16"),
    ("MAX_EVALUATION_REPORTS_PAGE", "A-16"),
    ("evaluation_report_key", "A-02"),
    ("GOAL_METRIC", "A-02"),
    ("EVALUATION_FAILURE_CATEGORIES", "A-02"),
    ("check_report_against_comparison", "X-03"),
    # Upstream contracts
    ("ComparisonResult", "A-02"),
    ("ResultManifest", "A-02"),
    ("Run", "A-02"),
    ("RunResultsView", "A-02"),
    ("PatchSet", "A-02"),
    ("ErrorEnvelope", "A-02"),
    ("ERROR_CODE_TABLE", "A-02"),
    ("to_error_envelope", "A-02"),
    # Authorization
    ("authorize", "A-12"),
    ("Role", "A-12"),
    ("PERMISSIONS", "A-12"),
    ("PERMISSION_MATRIX", "A-12"),
    ("AUTHZ_REASON_ERROR_CODE", "A-12"),
    ("resolve_role", "A-12"),
    # Project items
    ("project_items_partition_value", "EA-22"),
    ("Project", "EA-22"),
    # ID patterns and constants
    ("ID_PATTERNS", "EA-24"),
    ("D02_METRICS", "A-02"),
    ("BETTER_DIRECTION", "A-02"),
    ("PLANNING_LOCALES", "A-02"),
    ("SYNTHETIC_DEMAND_LIMITATION", "A-20"),
    ("COMPARISON_KINDS", "A-17"),
    ("MAX_COMPARISON_RUNS", "A-02"),
    ("MAX_LIMITATIONS", "A-02"),
    ("MAX_FINDINGS", "A-02"),
    ("MAX_NARRATIVE_LENGTH", "A-02"),
    ("MAX_MISMATCHES", "A-02"),
    ("MAX_MESSAGE_LENGTH", "A-02"),
    ("MAX_REQUEST_BODY_BYTES", "A-02"),
    # Shared helpers
    ("parse_contract", "A-02"),
    ("to_wire", "A-02"),
    ("load_json", "A-02"),
    ("canonical_json", "A-02"),
)

# Python names accepted for the spec's TypeScript spellings (reviewable substitutions).
ACCEPTED_EQUIVALENTS = {
    "EVALUATION_REQUEST_STATUSES": "EvaluationRequestStatus",
    "PLANNING_LOCALES": "SUPPORTED_LOCALES",
    "PERMISSIONS": "Permission",
    "InsufficientRun": "importable from simtj_contracts._generated.models only (not re-exported)",
}


def _find(name: str) -> bool:
    for module_name in LOOKUP_MODULES:
        module = importlib.import_module(module_name)
        if hasattr(module, name):
            return True
    return False


def test_required_contract_names_exist() -> None:
    missing = [f"{name} ({gap})" for name, gap in REQUIRED if not _find(name)]
    assert not missing, (
        "KNOWN BLOCKER (failing by design): missing contract names for ai-evaluation-agent: "
        + ", ".join(missing)
    )


def test_python_test_strategies_exist() -> None:
    """Hypothesis strategies for ComparisonResult, ResultManifest, Run, PatchSet and IDs (A-02)."""
    try:
        strategies = importlib.import_module("simtj_contracts.strategies")
    except ModuleNotFoundError:
        pytest.fail(
            "KNOWN BLOCKER (failing by design): simtj_contracts.strategies is missing "
            "(gap A-02: Python test strategies). Generators live in "
            "simtj_evaluation_agent.testing.generators until contracts-agent ships them."
        )
    for name in ("comparison_results", "result_manifests", "runs", "patch_sets", "ids"):
        assert hasattr(strategies, name), f"simtj_contracts.strategies.{name} (gap A-02)"


def test_shared_fixtures_exist() -> None:
    wording = FIXTURES / "wording" / "banned-wording.json"
    evaluation_index = FIXTURES / "evaluation" / "index.json"
    problems = []
    if not wording.is_file():
        problems.append("packages/contracts/fixtures/wording/banned-wording.json (gap X-08)")
    if not evaluation_index.is_file():
        problems.append("packages/contracts/fixtures/evaluation/index.json (gap X-02)")
    assert not problems, "KNOWN BLOCKER (failing by design): missing " + ", ".join(problems)


def test_packaged_prediction_list_equals_repository_fixture() -> None:
    """The packaged wording copy must equal the shared fixture (X-08)."""
    from simtj_evaluation_agent.guard import wording

    fixture = FIXTURES / "wording" / "banned-wording.json"
    assert fixture.is_file(), (
        "KNOWN BLOCKER (failing by design): banned-wording.json missing (gap X-08); the "
        "packaged guard/banned-wording.json is an INTERIM copy of the requirements glossary"
    )
    assert wording.packaged_prediction_document() == simtj_contracts.load_json(fixture.read_bytes())
    packaged = Path(wording.__file__).with_name("banned-wording.json")
    assert packaged.read_bytes() == fixture.read_bytes(), "the packaged copy must be byte-identical"


def test_parity_fixture_for_outcome_exists() -> None:
    """X-03: a parity case where only ``outcome`` differs must exist in the report fixtures."""
    invalid = FIXTURES / "evaluation" / "invalid" / "report-outcome-wrong.json"
    assert invalid.is_file(), "KNOWN BLOCKER: report-outcome-wrong.json missing (gap X-03)"
