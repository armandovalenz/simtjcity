"""Feature: data-contracts, Property 5: Invalid fixtures fail identically in both languages.

For any invalid fixture, the Python adapter (``to_contract_issues`` through ``parse_contract``)
returns the same top-level ``code`` and the same set of ``fieldErrors[].path`` values that the
TypeScript adapter recorded in ``fixtures/parity/ts/invalid-paths.jsonl.gz``, and both equal the
fixture's ``.expected.json``.

The artifact (written by ``tools/parity.ts``, task 16.1) holds one ``{fixture, code, paths}``
record per committed invalid fixture — a document ``invalid/<contract>/<case>.json`` or a
DC-23 recipe ``invalid/<contract>/<case>.recipe.json``. The artifact records a code and a path
set but no per-field codes; per the design statement, parity is over the top-level code and the
set of field-error paths. Per-field code equality is already asserted fixture-by-fixture by
``test_fixtures.py`` against each ``.expected.json``; this property is the cross-language check
that TS's recorded rejection and Python's rejection coincide over the whole committed corpus.

A parity property iterates the whole committed corpus (``testing.md``), so this test is
parameterized over every artifact record rather than sampling. It reads only committed files
(the TS-written artifact, the on-disk fixtures and their ``.expected.json``), never TS source.

Validates: Requirements 6.6, 17.3, 17.4
"""

import gzip
from typing import Any

import pytest

from simtj_contracts.fixtures import FIXTURES_DIR, RECIPE_SUFFIX, recipe_document
from simtj_contracts.models import CONTRACT_MODELS
from simtj_contracts.validation import load_json, parse_contract

INVALID_DIR = FIXTURES_DIR / "invalid"
INVALID_PATHS_ARTIFACT = FIXTURES_DIR / "parity" / "ts" / "invalid-paths.jsonl.gz"
EXPECTED_SUFFIX = ".expected.json"
_NO_MODELS_REASON = "no generated Pydantic models yet: CONTRACT_MODELS is filled in task 4.3"


def _contract_name(contract_dir: str) -> str:
    """``error-envelope`` -> ``ErrorEnvelope``; the TS runner uses the same rule."""
    return "".join(part[:1].upper() + part[1:] for part in contract_dir.split("-"))


def _read_records() -> list[dict[str, Any]]:
    """Every ``{fixture, code, paths}`` line of the TS-written ``invalid-paths`` artifact."""
    with gzip.open(INVALID_PATHS_ARTIFACT, "rb") as handle:
        records = [load_json(line) for line in handle if line.strip()]
    for record in records:
        assert record.keys() == {"fixture", "code", "paths"}, record
        assert isinstance(record["fixture"], str) and record["fixture"]
        assert isinstance(record["code"], str) and record["code"]
        paths = record["paths"]
        assert isinstance(paths, list) and all(isinstance(p, str) for p in paths)
    return records


def _fixture_document(fixture: str) -> Any:
    """The on-disk invalid fixture named by ``<contract-dir>/<case>``; a recipe is materialized.

    Mirrors ``test_fixtures.py``: a recipe (``<case>.recipe.json``) is verified (growth rule and
    SHA-256) and materialized in memory, never written to disk.
    """
    contract_dir, _, case = fixture.partition("/")
    base = INVALID_DIR / contract_dir / case
    doc_file = base.with_suffix(".json")
    if doc_file.is_file():
        return load_json(doc_file.read_bytes())
    recipe_file = base.with_name(case + RECIPE_SUFFIX)
    assert recipe_file.is_file(), f"no fixture for {fixture}"
    contract = _contract_name(contract_dir)
    raw = load_json(recipe_file.read_bytes())
    assert isinstance(raw, dict) and raw.get("contract") == contract, recipe_file.name
    return recipe_document(raw, f"invalid/{contract_dir}/{recipe_file.name}")


def _expected(fixture: str) -> dict[str, Any]:
    """The fixture's committed ``.expected.json`` (``code`` plus the expected ``paths`` set)."""
    contract_dir, _, case = fixture.partition("/")
    expected_file = INVALID_DIR / contract_dir / (case + EXPECTED_SUFFIX)
    assert expected_file.is_file(), f"missing {expected_file.name}"
    expected = load_json(expected_file.read_bytes())
    assert isinstance(expected, dict)
    return expected


_RECORDS = _read_records()


def test_invalid_paths_artifact_has_records() -> None:
    assert _RECORDS


@pytest.mark.parametrize("record", _RECORDS, ids=lambda r: r["fixture"])
def test_invalid_fixture_fails_identically_to_ts(record: dict[str, Any]) -> None:
    fixture = record["fixture"]
    contract = _contract_name(fixture.partition("/")[0])
    if not CONTRACT_MODELS:
        pytest.skip(f"{contract}: {_NO_MODELS_REASON}")
    assert contract in CONTRACT_MODELS, f"artifact names no registered model: {contract}"

    ts_code = record["code"]
    ts_paths = set(record["paths"])

    # Three-way equality: the TS-recorded rejection equals the fixture's own expectation...
    expected = _expected(fixture)
    assert ts_code == expected["code"], fixture
    assert ts_paths == set(expected["paths"]), fixture

    # ...and Python's rejection equals both.
    result = parse_contract(contract, _fixture_document(fixture))
    assert not result.ok, fixture
    assert result.issues is not None
    assert result.issues.code == ts_code, fixture
    assert {fe.path for fe in result.issues.field_errors} == ts_paths, fixture
