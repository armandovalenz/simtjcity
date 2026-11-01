"""Shared demand draft fixture runner, Python side.

Requirements 24.49, 24.50, 24.51, 24.52, 24.58, 24.59, 24.60; design "Zones and demand",
the demand-draft fixture table. Mirrors ``src/demand/demand-drafts.test.ts``: each case under
``fixtures/demand-drafts/<case>/`` holds a ``CreateDemandBuildRequest`` (``request.json``), the
``ZoneSet`` it refers to (``zone-set.json``) and an ``expected.json`` stating the schema-layer
and the builder-layer outcome.

This package owns only the schema layer. It asserts every ``ZoneSet`` parses, each
``CreateDemandBuildRequest`` is accepted or rejected at the schema layer exactly as its
``expected.schema`` states (criteria 15-21), and every ``expected.builder`` value is one of the
three design forms. The builder layer itself lives in ``synthetic-demand`` and ``2d-editor``.

Until the generated models land (task 4.3), ``CONTRACT_MODELS`` is empty and the parse tests
skip with a visible reason; the structural checks of the fixture files still run.
"""

import re
from pathlib import Path
from typing import Any

import pytest

from simtj_contracts._generated.constants import ERROR_CODES, FIELD_ERROR_ENTRY_CODES
from simtj_contracts.fixtures import DEMAND_DRAFT_FIXTURES_DIR
from simtj_contracts.models import CONTRACT_MODELS
from simtj_contracts.validation import load_json, parse_contract

_CRITERION = re.compile(r"[0-9]+\.[0-9]+")
_POINTER = re.compile(r"/.*", re.DOTALL)
_NO_MODELS_REASON = "no generated Pydantic models yet: CONTRACT_MODELS is filled in task 4.3"


def _read(path: Path) -> Any:
    return load_json(path.read_bytes())


def _case_dirs() -> list[Path]:
    if not DEMAND_DRAFT_FIXTURES_DIR.is_dir():
        return []
    return sorted(p for p in DEMAND_DRAFT_FIXTURES_DIR.iterdir() if p.is_dir())


CASES = [pytest.param(d, id=d.name) for d in _case_dirs()]


def _require_models() -> None:
    if not CONTRACT_MODELS:
        pytest.skip(_NO_MODELS_REASON)


def _assert_pointer(value: Any) -> None:
    assert isinstance(value, str) and _POINTER.fullmatch(value), value


def _assert_schema_outcome(outcome: Any) -> None:
    assert isinstance(outcome, dict)
    if "ok" in outcome:
        assert outcome == {"ok": True}
        return
    assert set(outcome) <= {"code", "paths", "fieldCodes"}
    assert outcome["code"] in ERROR_CODES
    paths = outcome["paths"]
    assert isinstance(paths, list) and paths
    for p in paths:
        _assert_pointer(p)
    for path, code in outcome.get("fieldCodes", {}).items():
        _assert_pointer(path)
        assert path in paths
        assert code in FIELD_ERROR_ENTRY_CODES, code


def _assert_builder_outcome(outcome: Any) -> None:
    """One of the three design forms: accept, top-level code + paths, or code + fieldErrors."""
    assert isinstance(outcome, dict)
    if "ok" in outcome:
        assert outcome == {"ok": True}
        return
    assert outcome["code"] in ERROR_CODES
    if "fieldErrors" in outcome:
        assert set(outcome) == {"code", "fieldErrors"}
        field_errors = outcome["fieldErrors"]
        assert isinstance(field_errors, list) and field_errors
        for fe in field_errors:
            assert set(fe) == {"path", "code"}
            _assert_pointer(fe["path"])
            assert fe["code"] in FIELD_ERROR_ENTRY_CODES, fe["code"]
    else:
        assert set(outcome) == {"code", "paths"}
        paths = outcome["paths"]
        assert isinstance(paths, list) and paths
        for p in paths:
            _assert_pointer(p)


def test_has_cases() -> None:
    assert CASES


def test_amended_cases_present() -> None:
    names = {d.name for d in _case_dirs()}
    assert {"valid", "od-bus", "od-bus-mixed", "slice-not-minute-aligned"} <= names


@pytest.mark.parametrize("case_dir", CASES)
def test_files_present_and_well_formed(case_dir: Path) -> None:
    for name in ("request.json", "zone-set.json", "expected.json"):
        assert (case_dir / name).is_file(), name
    expected = _read(case_dir / "expected.json")
    assert isinstance(expected, dict)
    assert set(expected) == {"criteria", "schema", "builder"}, sorted(expected)
    criteria = expected["criteria"]
    assert isinstance(criteria, list) and criteria
    assert all(isinstance(c, str) and _CRITERION.fullmatch(c) for c in criteria), criteria
    _assert_schema_outcome(expected["schema"])
    _assert_builder_outcome(expected["builder"])


@pytest.mark.parametrize("case_dir", CASES)
def test_zone_set_parses(case_dir: Path) -> None:
    _require_models()
    result = parse_contract("ZoneSet", _read(case_dir / "zone-set.json"))
    assert result.ok, result.issues


@pytest.mark.parametrize("case_dir", CASES)
def test_request_matches_schema_outcome(case_dir: Path) -> None:
    _require_models()
    expected = _read(case_dir / "expected.json")
    schema_outcome = expected["schema"]
    result = parse_contract("CreateDemandBuildRequest", _read(case_dir / "request.json"))

    if "ok" in schema_outcome:
        assert result.ok, result.issues
        return

    assert not result.ok
    assert result.issues is not None
    assert result.issues.code == schema_outcome["code"]
    assert {fe.path for fe in result.issues.field_errors} == set(schema_outcome["paths"])
    pairs = {(fe.path, fe.code) for fe in result.issues.field_errors}
    for path, code in schema_outcome.get("fieldCodes", {}).items():
        assert (path, code) in pairs, (path, code)
