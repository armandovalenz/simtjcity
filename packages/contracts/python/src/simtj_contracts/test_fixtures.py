"""Fixture_Suite runner, Python side (Requirements 6.5, 6.10, 17.2, 17.4, 18.6).

Mirrors ``src/fixtures.test.ts``: parameterized over a directory listing of
``valid/<contract>/<version|unversioned>/`` and ``invalid/<contract>/``. Only ``valid/`` and
``invalid/`` are walked. Valid fixtures must parse; invalid fixtures must fail with the
expected top-level ``code``, exactly the expected set of field error paths, and every listed
``fieldCodes`` entry.

A ``bound-<CONSTANT>.recipe.json`` (design DC-23) is one invalid fixture: the runner
materializes it in memory with ``recipe_document``, which checks its growth rule
(``RECIPE-RULE``) and SHA-256 (``RECIPE-HASH``), then asserts it like a document. Nothing is
written to disk.

Until the first generated model lands (task 4.3), ``CONTRACT_MODELS`` is empty and every
parse test is skipped with a visible reason. Once any model is registered, a fixture
directory whose Contract has no model is a failure, not a skip. The structural checks of the
fixture files run in either case.
"""

import itertools
import re
from pathlib import Path
from typing import Any

import pytest
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from simtj_contracts._generated.constants import (
    ERROR_CODES,
    FIELD_ERROR_ENTRY_CODES,
    MAX_FRAMES_PER_TRAJECTORY_CHUNK,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.fixtures import (
    FIXTURES_DIR,
    GROWTH_RULES,
    RECIPE_SEED_KEY,
    RECIPE_SUFFIX,
    GrowthError,
    RecipeError,
    UnknownGrowthRuleError,
    document_sha256,
    materialize_recipe,
    recipe_document,
)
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


def _case_name(file_name: str) -> str:
    """``<case>`` of a fixture document or recipe file name."""
    if file_name.endswith(RECIPE_SUFFIX):
        return file_name.removesuffix(RECIPE_SUFFIX)
    return file_name.removesuffix(".json")


def _invalid_document(contract: str, file: Path) -> Any:
    """The document of an invalid fixture; a recipe is materialized and verified in memory."""
    raw = _read(file)
    if not file.name.endswith(RECIPE_SUFFIX):
        return raw
    assert isinstance(raw, dict) and raw.get("contract") == contract, file.name
    return recipe_document(raw, f"invalid/{file.parent.name}/{file.name}")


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
        file.with_name(_case_name(file.name) + EXPECTED_SUFFIX),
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
    """Exactly one ``<case>.json`` or ``<case>.recipe.json`` per ``.expected.json``."""
    for contract_dir in _subdirectories(INVALID_DIR):
        names = {p.name for p in _json_files(contract_dir)}
        for name in names:
            if name.endswith(EXPECTED_SUFFIX):
                case = name.removesuffix(EXPECTED_SUFFIX)
                docs = [d for d in (f"{case}.json", f"{case}{RECIPE_SUFFIX}") if d in names]
                assert len(docs) == 1, f"{contract_dir.name}/{name}: {docs}"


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

    contract = _contract_name(contract_dir)
    doc = _invalid_document(contract, file)
    _require_model(contract)
    result = parse_contract(contract, doc)
    assert not result.ok
    assert result.issues is not None
    assert result.issues.code == expected["code"]
    assert {fe.path for fe in result.issues.field_errors} == set(paths)
    pairs = {(fe.path, fe.code) for fe in result.issues.field_errors}
    for pair in field_codes.items():
        assert pair in pairs, pair


# ---------------------------------------------------------------------------
# Bound fixture recipes (DC-23)

GROWTH_VECTORS_FILE = FIXTURES_DIR / "growth-rules" / "vectors.json"


def _vectors() -> list[dict[str, Any]]:
    data = _read(GROWTH_VECTORS_FILE)
    assert isinstance(data, dict)
    return data["vectors"]


def _vector(name: str) -> dict[str, Any]:
    return next(v for v in _vectors() if v["name"] == name)


def _recipe_from(vector: dict[str, Any], **changes: Any) -> dict[str, Any]:
    bound = {"constant": "MAX_X", "keyword": "maxItems", "value": vector["targetSize"] - 1}
    return {"recipeVersion": 1, "contract": "TestThing", "bound": bound, **vector, **changes}


def test_every_growth_rule_has_a_committed_vector() -> None:
    assert {v["growth"]["rule"] for v in _vectors()} == set(GROWTH_RULES)


@pytest.mark.parametrize("vector", _vectors(), ids=lambda v: v["name"])
def test_growth_rule_matches_committed_canonical_bytes(vector: dict[str, Any]) -> None:
    """Same canonical bytes and SHA-256 as ``src/tools/growth-rules.test.ts`` asserts."""
    doc = materialize_recipe(vector)
    if "canonical" in vector:
        assert canonical_json(doc) == vector["canonical"]
    assert document_sha256(doc) == vector["sha256"]


def test_materialization_is_pure() -> None:
    vector = _vector("append-frames")
    before = canonical_json(vector[RECIPE_SEED_KEY])
    first = materialize_recipe(vector)
    assert canonical_json(vector[RECIPE_SEED_KEY]) == before
    assert materialize_recipe(vector) == first


def test_recipe_document_returns_the_materialized_document() -> None:
    vector = _vector("distinct-ids")
    assert canonical_json(recipe_document(_recipe_from(vector), "r")) == vector["canonical"]


def test_recipe_with_one_changed_seed_value_fails_recipe_hash() -> None:
    vector = _vector("distinct-ids")
    changed = {"ops": [{"opId": "op-a", "x": 2}]}
    actual = document_sha256(materialize_recipe({**vector, RECIPE_SEED_KEY: changed}))
    with pytest.raises(RecipeError) as err:
        recipe_document(_recipe_from(vector, **{RECIPE_SEED_KEY: changed}), "r.recipe.json")
    assert str(err.value) == f"RECIPE-HASH r.recipe.json: expected {vector['sha256']}, got {actual}"


def test_unknown_growth_rule_fails_recipe_rule() -> None:
    recipe = _recipe_from(_vector("distinct-ids"), growth={"rule": "grow-sideways", "params": {}})
    with pytest.raises(RecipeError) as err:
        recipe_document(recipe, "r.recipe.json")
    assert str(err.value) == "RECIPE-RULE r.recipe.json: unknown growth rule grow-sideways"
    with pytest.raises(UnknownGrowthRuleError):
        materialize_recipe(recipe)


def test_growth_rule_rejects_inputs_it_cannot_grow() -> None:
    base = {
        RECIPE_SEED_KEY: {"items": [], "name": "abc"},
        "pointer": "/items",
        "growth": {"rule": "repeat-last-item", "params": {}},
        "targetSize": 3,
    }
    with pytest.raises(GrowthError):
        materialize_recipe(base)
    pad = {**base, "pointer": "/name", "growth": {"rule": "pad-ascii", "params": {}}}
    assert materialize_recipe(pad)["name"] == "abc"
    with pytest.raises(GrowthError):
        materialize_recipe({**pad, "targetSize": 2})
    with pytest.raises(GrowthError):
        materialize_recipe({**base, "pointer": "/missing"})


class _LargeVehicle(BaseModel):
    """Test-local large Contract: ``TrajectoryChunk`` is not registered yet."""

    model_config = ConfigDict(extra="forbid")
    vehicleId: str
    frames: list[tuple[float, float, float]] = Field(max_length=MAX_FRAMES_PER_TRAJECTORY_CHUNK)


class _LargeChunk(BaseModel):
    model_config = ConfigDict(extra="forbid")
    vehicles: list[_LargeVehicle]


def test_large_recipe_materializes_one_frame_over_the_bound() -> None:
    vector = _vector("append-frames-large")
    doc = recipe_document(_recipe_from(vector), "large")
    frames = doc["vehicles"][0]["frames"]
    assert len(frames) == MAX_FRAMES_PER_TRAJECTORY_CHUNK + 1
    assert all(a[0] < b[0] for a, b in itertools.pairwise(frames))
    with pytest.raises(ValidationError) as err:
        _LargeChunk.model_validate(doc)
    assert [(e["loc"], e["type"]) for e in err.value.errors()] == [
        (("vehicles", 0, "frames"), "too_long")
    ]
    doc["vehicles"][0]["frames"] = frames[:-1]
    _LargeChunk.model_validate(doc)
