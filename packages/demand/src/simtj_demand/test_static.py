"""Static check: pure-core modules perform no I/O (module checklist, requirement 10.2)."""

import ast
from pathlib import Path

import pytest

HERE = Path(__file__).parent

# Modules are listed here as they land; a listed module that does not exist yet is skipped.
PURE_CORE = (
    "errors",
    "request",
    "semantics",
    "zones",
    "allocation",
    "odformat",
    "vtypes",
    "canonical_xml",
    "routability",
    "outcome",
    "fingerprint",
    "manifest",
)
FORBIDDEN_MODULES = frozenset({"boto3", "botocore", "subprocess", "time", "datetime"})


def forbidden_uses(source: str) -> list[str]:
    found: list[str] = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            found += [a.name for a in node.names if a.name.split(".")[0] in FORBIDDEN_MODULES]
        elif isinstance(node, ast.ImportFrom):
            root = (node.module or "").split(".")[0]
            if root in FORBIDDEN_MODULES:
                found.append(node.module or "")
            if root == "os" and any(a.name == "environ" for a in node.names):
                found.append("os.environ")
        elif (
            isinstance(node, ast.Attribute)
            and node.attr == "environ"
            and isinstance(node.value, ast.Name)
            and node.value.id == "os"
        ):
            found.append("os.environ")
    return found


@pytest.mark.parametrize("module", PURE_CORE)
def test_pure_core_module_has_no_io_imports(module: str) -> None:
    path = HERE / f"{module}.py"
    if not path.exists():
        pytest.skip(f"{module}.py has not landed yet")
    assert forbidden_uses(path.read_text(encoding="utf-8")) == []


@pytest.mark.parametrize(
    "source",
    [
        "import boto3",
        "from subprocess import run",
        "import time",
        "from datetime import datetime",
        "import os\nx = os.environ",
        "from os import environ",
    ],
)
def test_detector_flags_forbidden_use(source: str) -> None:
    assert forbidden_uses(source) != []


def test_detector_accepts_clean_source() -> None:
    assert forbidden_uses("import json\nfrom pathlib import Path\n") == []


# --- Patch-set independence (task 15.1, requirement 9.1) -------------------------------------

FORBIDDEN_PARAMETER_PARTS = ("patch", "scenario", "intervention", "operation")
SCENARIO_KEY_BUILDERS = frozenset(
    {"scenario_interventions_key", "scenario_manifest_key", "_scenario_version_key"}
)
PRODUCTION_MODULES = sorted(
    p for p in HERE.glob("*.py") if not p.name.startswith("test_") and p.name != "conftest.py"
)


def _function_parameters(module: str, function: str) -> list[str]:
    tree = ast.parse((HERE / f"{module}.py").read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef) and node.name == function:
            a = node.args
            return [x.arg for x in (*a.posonlyargs, *a.args, *a.kwonlyargs)] + [
                x.arg for x in (a.vararg, a.kwarg) if x is not None
            ]
    raise AssertionError(f"{function} not found in {module}.py")


def _names_with_forbidden_part(names: list[str]) -> list[str]:
    return [n for n in names if any(part in n.lower() for part in FORBIDDEN_PARAMETER_PARTS)]


def _scenario_key_uses(source: str) -> list[str]:
    found: list[str] = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.ImportFrom):
            found += [a.name for a in node.names if a.name in SCENARIO_KEY_BUILDERS]
        elif isinstance(node, ast.Name) and node.id in SCENARIO_KEY_BUILDERS:
            found.append(node.id)
        elif isinstance(node, ast.Attribute) and node.attr in SCENARIO_KEY_BUILDERS:
            found.append(node.attr)
    return found


@pytest.mark.parametrize(
    ("module", "function"), [("pipeline", "build_artifacts"), ("orchestrator", "run_build")]
)
def test_build_entry_points_take_no_patch_set_or_scenario_parameter(
    module: str, function: str
) -> None:
    params = _function_parameters(module, function)
    assert params  # the function was found and has parameters
    assert _names_with_forbidden_part(params) == []


def test_job_input_and_request_fields_name_no_patch_set_or_scenario() -> None:
    fields: list[str] = []
    for module, cls in (("orchestrator", "JobInput"), ("request", "DemandRequest")):
        tree = ast.parse((HERE / f"{module}.py").read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ClassDef) and node.name == cls:
                fields += [
                    s.target.id
                    for s in node.body
                    if isinstance(s, ast.AnnAssign) and isinstance(s.target, ast.Name)
                ]
    assert fields
    assert _names_with_forbidden_part(fields) == []


@pytest.mark.parametrize("path", PRODUCTION_MODULES, ids=lambda p: p.name)
def test_no_module_builds_scenario_or_scenario_version_keys(path: Path) -> None:
    assert _scenario_key_uses(path.read_text(encoding="utf-8")) == []


def test_independence_detectors_flag_violations() -> None:
    assert _names_with_forbidden_part(["req", "patch_set"]) == ["patch_set"]
    assert _names_with_forbidden_part(["scenarioVersionId"]) == ["scenarioVersionId"]
    assert _scenario_key_uses("from simtj_contracts import scenario_manifest_key") != []
    assert _scenario_key_uses("import simtj_contracts as c\nc.scenario_interventions_key()") != []
    assert _scenario_key_uses("from simtj_contracts import demand_manifest_key") == []
