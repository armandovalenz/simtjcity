"""Example-based unit tests for the scenario helpers (task 9.4; Requirements 3.3, 3.4,
4.9, 4.10, 25.4, 25.5).

The Python twin of ``src/scenario/scenario-helpers.test.ts``. Pins the documented happy
path and the documented error of ``check_patch_set_references`` (``reference_checker.py``)
and ``check_version_matches_patch_set`` (``helpers.py``), two merge-then-parse examples that
show ``merge_candidate_operations`` output being rejected by the ``PatchSet`` schema (25.5),
and the purity of ``operation_target.py``. The exhaustive FOR ALL coverage is the sibling
property tests (9.5, 9.6, 9.7, 9.9), not this file.
"""

import ast
from pathlib import Path

from simtj_contracts import operation_target
from simtj_contracts.helpers import check_version_matches_patch_set
from simtj_contracts.operation_target import merge_candidate_operations
from simtj_contracts.reference_checker import ReferenceError, check_patch_set_references
from simtj_contracts.validation import load_json, parse_contract

_FIXTURES = Path(__file__).parents[3] / "fixtures" / "valid"


def _read(relative: str) -> dict[str, object]:
    return load_json((_FIXTURES / relative).read_bytes())


# A schema-valid NetworkIdIndex whose IDs match the committed patch-set fixture.
_INDEX: dict[str, object] = {
    "schemaVersion": "1.0.0",
    "networkRevisionId": "net-zonario01",
    "edgeIds": ["e-paseo-1", "e-sanchez-2"],
    "junctionIds": ["j-cruce-9"],
    "signalizedJunctionIds": [{"junctionId": "j-cruce-9", "phaseIds": ["p-0"]}],
    "transitStopIds": ["s-stop-a", "s-stop-b", "s-stop-c"],
    "transitRouteIds": ["r-ruta-vieja"],
}

_PATCH_SET = _read("patch-set/1.0.0/mixed-operations.json")
_VERSION = _read("scenario-version/1.0.0/user-first-version.json")


# ---------------------------------------------------------------------------
# check_patch_set_references (3.3, 3.4)
# ---------------------------------------------------------------------------


def test_reference_checker_empty_when_every_target_resolves() -> None:
    assert check_patch_set_references(_PATCH_SET, _INDEX) == []


def test_reference_checker_one_network_revision_mismatch() -> None:
    errors = check_patch_set_references(
        {**_PATCH_SET, "baseNetworkRevisionId": "net-other"}, _INDEX
    )
    assert errors == [
        ReferenceError("NETWORK_REVISION_MISMATCH", expected="net-zonario01", actual="net-other")
    ]


def test_reference_checker_unknown_reference_names_opid_path_and_id() -> None:
    patch_set = {
        **_PATCH_SET,
        "operations": [{"opId": "op-x", "type": "REVERSE_DIRECTION", "edgeId": "e-missing"}],
    }
    assert check_patch_set_references(patch_set, _INDEX) == [
        ReferenceError(
            "UNKNOWN_REFERENCE",
            op_id="op-x",
            path="/operations/0/edgeId",
            unresolved_id="e-missing",
        )
    ]


# ---------------------------------------------------------------------------
# check_version_matches_patch_set (4.9, 4.10)
# ---------------------------------------------------------------------------


def test_version_matches_empty_when_agree() -> None:
    # The fixture version has operationCount 0; the empty-operations patch set agrees.
    empty_patch_set = {**_PATCH_SET, "operations": []}
    assert check_version_matches_patch_set(_VERSION, empty_patch_set) == []


def test_version_matches_network_mismatch_first() -> None:
    version = {**_VERSION, "networkRevisionId": "net-other"}
    errors = check_version_matches_patch_set(version, _PATCH_SET)
    assert [(e.code, e.path) for e in errors] == [
        ("NETWORK_REVISION_MISMATCH", "/networkRevisionId")
    ]


def test_version_matches_count_mismatch() -> None:
    # Network revisions agree (both net-zonario01); the version claims 0 ops, the set has 5.
    errors = check_version_matches_patch_set(_VERSION, _PATCH_SET)
    assert [(e.code, e.path) for e in errors] == [("PATCH_SET_MISMATCH", "/operationCount")]


# ---------------------------------------------------------------------------
# merge output rejected by PatchSet parsing (25.5)
# ---------------------------------------------------------------------------


def test_merged_201_operations_fail_with_too_many_items() -> None:
    # 200 distinct source ops on 200 distinct edges, plus one candidate on a 201st
    # edge: the merge keeps all of them (no shared target), giving 201.
    source = [
        {"opId": f"op-s{i}", "type": "REVERSE_DIRECTION", "edgeId": f"e-{i}"} for i in range(200)
    ]
    candidate = [{"opId": "op-c0", "type": "REVERSE_DIRECTION", "edgeId": "e-200"}]
    merged = merge_candidate_operations(source, candidate)
    assert len(merged) == 201

    result = parse_contract(
        "PatchSet",
        {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": "net-zonario01",
            "operations": merged,
        },
    )
    assert not result.ok
    assert result.issues is not None
    assert result.issues.code == "VALIDATION_ERROR"
    assert [(e.path, e.code) for e in result.issues.field_errors] == [
        ("/operations", "TOO_MANY_ITEMS")
    ]


def test_shared_opid_on_different_targets_fails_with_duplicate() -> None:
    # Shared opId, different target keys (edge vs route): the merge keeps both, so
    # RF-01 reports DUPLICATE at the second occurrence's opId.
    source = [{"opId": "op-dup", "type": "REVERSE_DIRECTION", "edgeId": "e-paseo-1"}]
    candidate = [{"opId": "op-dup", "type": "REMOVE_TRANSIT_ROUTE", "routeId": "r-ruta-vieja"}]
    merged = merge_candidate_operations(source, candidate)
    assert len(merged) == 2

    result = parse_contract(
        "PatchSet",
        {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": "net-zonario01",
            "operations": merged,
        },
    )
    assert not result.ok
    assert result.issues is not None
    assert ("/operations/1/opId", "DUPLICATE") in [
        (e.path, e.code) for e in result.issues.field_errors
    ]


# ---------------------------------------------------------------------------
# operation_target.py purity (25.4)
# ---------------------------------------------------------------------------


def test_operation_target_imports_no_io_clock_or_environment_module() -> None:
    tree = ast.parse(Path(operation_target.__file__).read_text(encoding="utf-8"))
    imported: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module is not None:
            imported.add(node.module.split(".")[0])
    # The only import is ``collections`` (collections.abc) for the typing aliases.
    assert imported <= {"collections"}
    assert imported.isdisjoint({"datetime", "time", "calendar", "os", "zoneinfo", "sys", "random"})
