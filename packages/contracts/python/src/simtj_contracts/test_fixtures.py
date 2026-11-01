"""Fixture_Suite runner, Python side (Requirements 6.5, 6.10, 17.2, 17.4, 18.6).

Mirrors ``src/fixtures.test.ts``: parameterized over a directory listing of
``valid/<contract>/<version|unversioned>/`` and ``invalid/<contract>/``. Only ``valid/`` and
``invalid/`` are walked. Valid fixtures must parse; invalid fixtures must fail with the
expected top-level ``code``, exactly the expected set of field error paths, and every listed
``fieldCodes`` entry.

Until the first generated model lands (task 4.3), ``CONTRACT_MODELS`` is empty and every
parse test is skipped with a visible reason. Once any model is registered, a fixture
directory whose Contract has no model is a failure, not a skip. The structural checks of the
fixture files run in either case.
"""

import re
from pathlib import Path
from typing import Any

import pytest

from simtj_contracts._generated.constants import ERROR_CODES, FIELD_ERROR_ENTRY_CODES
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.models import CONTRACT_MODELS
from simtj_contracts.validation import load_json, parse_contract

VALID_DIR = FIXTURES_DIR / "valid"
INVALID_DIR = FIXTURES_DIR / "invalid"
EXPECTED_SUFFIX = ".expected.json"
UNVERSIONED = "unversioned"

_SEMVER = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
_CRITERION = re.compile(r"[0-9]+\.[0-9]+")
_REFINEMENT = re.compile(r"RF-[0-9]{2}[a-z]?")
_EXPECTED_KEYS = frozenset({"code", "paths", "fieldCodes", "criteria", "refinements"})
_NO_MODELS_REASON = "no generated Pydantic models yet: CONTRACT_MODELS is filled in task 4.3"


def _contract_name(contract_dir: str) -> str:
    """``error-envelope`` -> ``ErrorEnvelope``; the TS runner uses the same rule."""
    return "".join(part[:1].upper() + part[1:] for part in contract_dir.split("-"))


def _subdirectories(directory: Path) -> list[Path]:
    if not directory.is_dir():
        return []
    return sorted(p for p in directory.iterdir() if p.is_dir())


def _json_files(directory: Path) -> list[Path]:
    return sorted(p for p in directory.iterdir() if p.is_file() and p.name.endswith(".json"))


def _read(path: Path) -> Any:
    return load_json(path.read_bytes())


def _require_model(contract: str) -> None:
    if not CONTRACT_MODELS:
        pytest.skip(f"{contract}: {_NO_MODELS_REASON}")
    assert contract in CONTRACT_MODELS, f"fixture directory names no registered model: {contract}"


VALID_CASES = [
    pytest.param(
        contract_dir.name,
        version_dir.name,
        file,
        id=f"{contract_dir.name}/{version_dir.name}/{file.name}",
    )
    for contract_dir in _subdirectories(VALID_DIR)
    for version_dir in _subdirectories(contract_dir)
    for file in _json_files(version_dir)
]

INVALID_CASES = [
    pytest.param(
        contract_dir.name,
        file,
        file.with_name(file.name.removesuffix(".json") + EXPECTED_SUFFIX),
        id=f"{contract_dir.name}/{file.name.removesuffix('.json')}",
    )
    for contract_dir in _subdirectories(INVALID_DIR)
    for file in _json_files(contract_dir)
    if not file.name.endswith(EXPECTED_SUFFIX)
]


def test_fixture_suite_has_cases() -> None:
    assert VALID_CASES
    assert INVALID_CASES


def test_every_expected_file_has_a_document() -> None:
    for contract_dir in _subdirectories(INVALID_DIR):
        names = {p.name for p in _json_files(contract_dir)}
        for name in names:
            if name.endswith(EXPECTED_SUFFIX):
                doc = name.removesuffix(EXPECTED_SUFFIX) + ".json"
                assert doc in names, f"{contract_dir.name}/{name} has no {doc}"


@pytest.mark.parametrize(("contract_dir", "version_dir", "file"), VALID_CASES)
def test_valid_fixture_parses(contract_dir: str, version_dir: str, file: Path) -> None:
    doc = _read(file)
    if version_dir != UNVERSIONED:
        # Retained earlier versions stay under their own directory (18.6).
        assert _SEMVER.fullmatch(version_dir), version_dir
        assert isinstance(doc, dict)
        assert doc.get("schemaVersion") == version_dir

    contract = _contract_name(contract_dir)
    _require_model(contract)
    result = parse_contract(contract, doc)
    assert result.ok, result.issues


@pytest.mark.parametrize(("contract_dir", "file", "expected_file"), INVALID_CASES)
def test_invalid_fixture_fails_as_expected(
    contract_dir: str, file: Path, expected_file: Path
) -> None:
    assert expected_file.is_file(), f"missing {expected_file.name}"
    expected = _read(expected_file)
    assert isinstance(expected, dict)
    assert set(expected) <= _EXPECTED_KEYS, sorted(set(expected) - _EXPECTED_KEYS)
    assert expected["code"] in ERROR_CODES
    paths = expected["paths"]
    assert isinstance(paths, list) and paths and all(isinstance(p, str) for p in paths)
    field_codes: dict[str, str] = expected.get("fieldCodes", {})
    assert isinstance(field_codes, dict)
    for path, code in field_codes.items():
        assert path in paths, path
        assert code in FIELD_ERROR_ENTRY_CODES, code
    criteria = expected["criteria"]
    assert isinstance(criteria, list) and criteria
    assert all(isinstance(c, str) and _CRITERION.fullmatch(c) for c in criteria), criteria
    refinements = expected["refinements"]
    assert isinstance(refinements, list)
    assert all(isinstance(r, str) and _REFINEMENT.fullmatch(r) for r in refinements), refinements

    doc = _read(file)
    contract = _contract_name(contract_dir)
    _require_model(contract)
    result = parse_contract(contract, doc)
    assert not result.ok
    assert result.issues is not None
    assert result.issues.code == expected["code"]
    assert {fe.path for fe in result.issues.field_errors} == set(paths)
    pairs = {(fe.path, fe.code) for fe in result.issues.field_errors}
    for pair in field_codes.items():
        assert pair in pairs, pair
