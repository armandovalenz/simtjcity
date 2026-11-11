"""DC-33: the AI request contracts, the G-08 pages and the report additions (Python side).

Mirrors ``src/ai/ai-requests.test.ts``: the ``fixtures/evaluation`` suite must parse or fail
exactly as listed (the same ``index.json`` the TypeScript test reads), the G-09 page field is
``nextCursor``, a finding ``outcome`` is compared by ``check_report_against_comparison``, and
the status couplings hold for every status.
"""

from pathlib import Path
from typing import Any

import pytest

from simtj_contracts import (
    EVALUATION_REQUEST_STATUSES,
    GOAL_METRIC,
    PLANNING_REQUEST_STATUSES,
)
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.models import EvaluationReport, check_report_against_comparison
from simtj_contracts.validation import load_json, parse_contract

EVALUATION_DIR: Path = FIXTURES_DIR / "evaluation"
INDEX: dict[str, Any] = load_json((EVALUATION_DIR / "index.json").read_bytes())


def _read(file: str) -> Any:
    return load_json((EVALUATION_DIR / file).read_bytes())


def _pairs(contract: str, doc: object) -> set[tuple[str, str]]:
    result = parse_contract(contract, doc)
    if result.ok:
        return set()
    assert result.issues is not None
    return {(fe.path, fe.code) for fe in result.issues.field_errors}


@pytest.mark.parametrize("entry", INDEX["valid"], ids=lambda e: e["file"])
def test_valid_evaluation_fixture_parses(entry: dict[str, Any]) -> None:
    assert _pairs(entry["contract"], _read(entry["file"])) == set()


@pytest.mark.parametrize("entry", INDEX["invalid"], ids=lambda e: e["file"])
def test_invalid_evaluation_fixture_fails_as_listed(entry: dict[str, Any]) -> None:
    pairs = _pairs(entry["contract"], _read(entry["file"]))
    assert {path for path, _ in pairs} == set(entry["paths"])
    for path, code in entry["fieldCodes"].items():
        assert (path, code) in pairs


def test_every_evaluation_request_status_has_a_valid_view_fixture() -> None:
    statuses = {
        _read(e["file"])["status"]
        for e in INDEX["valid"]
        if e["contract"] == "EvaluationRequestView"
    }
    assert statuses == set(EVALUATION_REQUEST_STATUSES)


def test_planning_statuses_are_the_evaluation_statuses_without_insufficient_data() -> None:
    assert tuple(PLANNING_REQUEST_STATUSES) == tuple(
        s for s in EVALUATION_REQUEST_STATUSES if s != "INSUFFICIENT_DATA"
    )
    assert GOAL_METRIC["increase_throughput"] == "throughputVehicles"


@pytest.mark.parametrize("contract", ["RunPage", "ScenarioPage"])
def test_page_field_is_next_cursor_not_next_token(contract: str) -> None:
    assert _pairs(contract, {"items": [], "nextToken": None}) == {
        ("/nextCursor", "REQUIRED"),
        ("/nextToken", "UNDECLARED_PROPERTY"),
    }
    assert _pairs(contract, {"items": [], "nextCursor": None}) == set()


def test_finding_outcome_is_compared_with_the_delta_entry() -> None:
    report_doc = _read("valid/view-succeeded.json")["report"]
    report = EvaluationReport.model_validate(report_doc)
    finding = report_doc["findings"][0]

    class _Delta:
        candidate_run_id = finding["candidateRunId"]
        metric = finding["metric"]
        unit = finding["unit"]
        baseline = finding["baseline"]
        candidate = finding["candidate"]
        delta = finding["delta"]
        outcome = "IMPROVED"

    class _Comparison:
        comparison_id = report.comparison_id
        comparison_kind = report.comparison_kind
        comparable = report.comparable
        deltas = (_Delta,)

    assert check_report_against_comparison(report, _Comparison) is None  # type: ignore[arg-type]
    _Delta.outcome = "REGRESSED"
    mismatch = check_report_against_comparison(report, _Comparison)  # type: ignore[arg-type]
    assert mismatch is not None
    assert (mismatch.path, mismatch.reason) == ("/findings/0/outcome", "VALUE_MISMATCH")
