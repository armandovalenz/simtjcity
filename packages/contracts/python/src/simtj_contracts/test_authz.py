"""Example-based unit tests for the access-control family in Python (Requirements
23.6, 23.16, 23.19). The exhaustive parity/monotonicity/invariant properties live
in the TypeScript sibling files (6.4-6.7); here we pin the matrix against both the
design table and ``docs/ACCESS_CONTROL.md``, the reason-to-code map, a happy path
and a documented denial for ``authorize`` and ``resolve_role``, and the purity of
``authz.py``.
"""

import ast
import re
from pathlib import Path

import pytest

from simtj_contracts import authz
from simtj_contracts._generated.constants import (
    PERMISSION_MATRIX,
    PERMISSIONS,
    ROLES,
)
from simtj_contracts.authz import AUTHZ_REASON_ERROR_CODE, authorize, resolve_role

# docs/ACCESS_CONTROL.md lives at the repo root. test_helpers.py uses parents[3]
# for packages/contracts; the repo root is parents[5].
_ACCESS_CONTROL_DOC = (
    Path(__file__).resolve().parents[5] / "docs" / "ACCESS_CONTROL.md"
).read_text(encoding="utf-8")

# The documented column order is Admin, Scenario Admin, Scenario Runner, 3D Player,
# which is exactly ROLES[0..3].
_DOC_ROLE_ORDER: tuple[str, ...] = tuple(ROLES)

# The design table (design.md "Access control"), transcribed independently of the
# production matrix. Column order is admin, scenario-admin, scenario-runner, player.
_A, _D, _C = "ALLOW", "DENY", "ALLOW_IF_RUN_CREATOR"
_DESIGN_TABLE: dict[str, tuple[str, str, str, str]] = {
    "project.view": (_A, _A, _A, _A),
    "project.create": (_A, _D, _D, _D),
    "project.delete": (_A, _D, _D, _D),
    "project.members.manage": (_A, _D, _D, _D),
    "studyArea.prepare": (_A, _A, _D, _D),
    "zones.manage": (_A, _D, _D, _D),
    "demand.edit": (_A, _A, _D, _D),
    "scenario.create": (_A, _A, _D, _D),
    "scenarioVersion.save": (_A, _A, _D, _D),
    "proposal.request": (_A, _A, _D, _D),
    "proposal.approve": (_A, _A, _D, _D),
    "run.create": (_A, _A, _A, _D),
    "run.cancel": (_A, _A, _C, _D),
    "run.viewLive": (_A, _A, _A, _D),
    "run.replay": (_A, _A, _A, _A),
    "comparison.create": (_A, _A, _A, _D),
    "comparison.view": (_A, _A, _A, _A),
    "evaluation.request": (_A, _A, _D, _D),
    "evaluation.view": (_A, _A, _A, _A),
    "helper.use": (_A, _A, _D, _D),
    "admin.limits": (_A, _D, _D, _D),
    "admin.fallbackFlag": (_A, _D, _D, _D),
    "admin.users.manage": (_A, _D, _D, _D),
}


def _cell_to_grant(raw: str, role: str) -> str:
    """Map one markdown matrix cell to a grant, per Requirement 23.6 and DC-8."""
    cell = raw.strip()
    if re.fullmatch(r"own runs only", cell, re.IGNORECASE):
        return _C
    if re.fullmatch(r"via deploy only", cell, re.IGNORECASE):
        return _A if role == "simtj-admin" else _D
    if re.match(r"y\b", cell, re.IGNORECASE):
        return _A
    if re.fullmatch(r"[\u2013-]", cell):
        return _D
    raise ValueError(f"Unrecognized matrix cell for {role}: {raw!r}")


def _parse_doc_matrix() -> dict[str, dict[str, str]]:
    permission_set = set(PERMISSIONS)
    result: dict[str, dict[str, str]] = {}
    for line in _ACCESS_CONTROL_DOC.splitlines():
        if not line.lstrip().startswith("|"):
            continue
        cells = [c.strip() for c in line.split("|")[1:-1]]
        if len(cells) != 1 + len(_DOC_ROLE_ORDER):  # perm column + 4 roles
            continue
        perms = [tok for tok in re.findall(r"`([^`]+)`", cells[0]) if tok in permission_set]
        if not perms:
            continue
        row = {role: _cell_to_grant(cells[i + 1], role) for i, role in enumerate(_DOC_ROLE_ORDER)}
        for perm in perms:
            result[perm] = row
    return result


def test_design_table_covers_every_permission() -> None:
    assert set(_DESIGN_TABLE) == set(PERMISSIONS)


@pytest.mark.parametrize("permission", PERMISSIONS)
def test_matrix_equals_design_table(permission: str) -> None:
    expected = _DESIGN_TABLE[permission]
    for i, role in enumerate(ROLES):
        assert PERMISSION_MATRIX[role][permission] == expected[i]


def test_doc_matrix_parses_every_permission() -> None:
    assert set(_parse_doc_matrix()) == set(PERMISSIONS)


@pytest.mark.parametrize("permission", PERMISSIONS)
def test_matrix_equals_access_control_doc(permission: str) -> None:
    doc_row = _parse_doc_matrix()[permission]
    for role in ROLES:
        assert PERMISSION_MATRIX[role][permission] == doc_row[role]


def test_authz_reason_error_code_values() -> None:
    """23.19: role denials -> FORBIDDEN, non-member -> NOT_FOUND."""
    assert dict(AUTHZ_REASON_ERROR_CODE) == {
        "ROLE_DENIED": "FORBIDDEN",
        "NOT_RUN_CREATOR": "FORBIDDEN",
        "NOT_A_MEMBER": "NOT_FOUND",
    }


def test_authorize_happy_path() -> None:
    assert authorize(
        role="simtj-scenario-runner",
        permission="run.create",
        is_project_member=True,
        is_run_creator=False,
    ) == {"allowed": True, "reason": None}


def test_authorize_documented_denial() -> None:
    """23.14: scenario-runner cancelling a run they did not create -> NOT_RUN_CREATOR."""
    result = authorize(
        role="simtj-scenario-runner",
        permission="run.cancel",
        is_project_member=True,
        is_run_creator=False,
    )
    assert result == {"allowed": False, "reason": "NOT_RUN_CREATOR"}
    assert AUTHZ_REASON_ERROR_CODE[result["reason"]] == "FORBIDDEN"


def test_resolve_role_happy_path() -> None:
    """23.17: highest-ranked recognized role wins."""
    assert resolve_role(["simtj-player", "simtj-scenario-admin"]) == "simtj-scenario-admin"


def test_resolve_role_documented_denial() -> None:
    """23.18: no recognized group -> None."""
    assert resolve_role(["some-other-group", "another"]) is None
    assert resolve_role([]) is None


def test_authz_imports_no_io_clock_or_environment_module() -> None:
    """23.16: the Authorizer and Role_Resolver are pure. Mirror test_helpers.py."""
    tree = ast.parse(Path(authz.__file__).read_text(encoding="utf-8"))
    imported: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module is not None:
            imported.add(node.module.split(".")[0])
    assert imported <= {"typing", "simtj_contracts"}
    assert imported.isdisjoint({"os", "time", "datetime", "random", "sys", "socket", "pathlib"})
