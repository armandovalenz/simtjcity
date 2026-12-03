"""Static checks over ``src/`` (Requirements 8.4, 12.3, 12.4; module checklist of tasks.md).

An AST scan, so a banned import or string fails the suite as modules land.
"""

import ast
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parent
PURE_CORE_ROOTS = {
    "limits",
    "access",
    "api/admission",
    "api/idempotency",
    "api/rate_limit",
    "api/view",
    "tools/shaping",
    "tools/caps",
    "tools/ledger",
    "worker/policy",
    "agent/budget",
    "agent/untrusted",
}
PURE_CORE_DIRS = {"guard"}
BANNED_PURE_IMPORTS = {"boto3", "botocore", "httpx", "strands", "bedrock_agentcore", "time"}
BANNED_NOW_CALLS = {"now", "utcnow", "today"}
BANNED_STRINGS = ("_evaluation", "evaluation-api", "evaluation-worker")
BANNED_MODEL_STRINGS = ("anthropic.", "claude")
# The Spín delegation tool is named ``delegate_evaluation``. It only records an action for the
# Helper_API and never reaches the evaluation runtime, so that one module may name it.
EVALUATION_TOOL_NAME_MODULES = {"helper/delegation.py"}


def _product_sources() -> list[Path]:
    return sorted(
        p
        for p in SRC.rglob("*.py")
        if not p.name.startswith("test_") and "__pycache__" not in p.parts
    )


def _is_pure_core(path: Path) -> bool:
    rel = path.relative_to(SRC)
    stem = rel.with_suffix("").as_posix()
    return stem in PURE_CORE_ROOTS or (len(rel.parts) > 1 and rel.parts[0] in PURE_CORE_DIRS)


def _imports(tree: ast.AST) -> list[tuple[str, int]]:
    found: list[tuple[str, int]] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found += [(a.name, node.lineno) for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.module:
            found.append((node.module, node.lineno))
    return found


def _strings(tree: ast.AST) -> list[tuple[str, int]]:
    return [
        (n.value, n.lineno)
        for n in ast.walk(tree)
        if isinstance(n, ast.Constant) and isinstance(n.value, str)
    ]


@pytest.mark.parametrize("path", _product_sources(), ids=lambda p: p.relative_to(SRC).as_posix())
def test_product_module_static_rules(path: Path) -> None:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    where = path.relative_to(SRC).as_posix()

    for module, line in _imports(tree):
        assert module.split(".")[0] != "simtj_evaluation_agent", f"{where}:{line} imports it (12.3)"
    for text, line in _strings(tree):
        lowered = text.lower()
        for banned in BANNED_STRINGS:
            if banned == "_evaluation" and where in EVALUATION_TOOL_NAME_MODULES:
                continue
            assert banned not in lowered, (
                f"{where}:{line} names the evaluation runtime (12.3, 12.4)"
            )
        for banned in BANNED_MODEL_STRINGS:
            assert banned not in lowered, f"{where}:{line} names a model vendor (8.4)"

    if not _is_pure_core(path):
        return
    for module, line in _imports(tree):
        assert module.split(".")[0] not in BANNED_PURE_IMPORTS, f"{where}:{line} imports {module}"
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute) and node.attr == "environ":
            pytest.fail(f"{where}:{node.lineno} reads os.environ")
        if isinstance(node, ast.ImportFrom) and node.module == "os":
            pytest.fail(f"{where}:{node.lineno} imports from os")
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr in BANNED_NOW_CALLS
        ):
            pytest.fail(f"{where}:{node.lineno} reads the wall clock")


def test_banned_api_rule_is_configured() -> None:
    """The ruff ``banned-api`` rule names simtj_evaluation_agent and Requirement 12.3."""
    config = (SRC.parents[1] / "pyproject.toml").read_text(encoding="utf-8")
    assert '"simtj_evaluation_agent".msg' in config
    assert "12.3" in config


TRANSITIVE_BANNED = ("boto3", "botocore", "httpx", "strands", "bedrock_agentcore")


def _pure_core_modules() -> list[str]:
    names = []
    for path in _product_sources():
        if _is_pure_core(path):
            rel = path.relative_to(SRC).with_suffix("")
            names.append("simtj_planning_agent." + ".".join(rel.parts))
    return names


@pytest.mark.parametrize("module", _pure_core_modules())
def test_pure_core_does_not_load_io_libraries_transitively(module: str) -> None:
    """A pure-core module loads none of the banned I/O libraries, even through its imports."""
    import subprocess
    import sys

    probe = (
        f"import sys, {module}\n"
        f"bad = sorted(n for n in sys.modules if n.split('.')[0] in {TRANSITIVE_BANNED!r})\n"
        "print(','.join(bad))\n"
    )
    done = subprocess.run(
        [sys.executable, "-c", probe], capture_output=True, text=True, check=True, timeout=60
    )
    assert done.stdout.strip() == "", f"{module} loads {done.stdout.strip()}"


def test_no_module_writes_scenario_versions_or_interventions() -> None:
    """5.2, 5.3: no source names a scenario-version key builder or writes ``SCENARIO#`` keys."""
    banned_calls = {"scenario_interventions_key", "scenario_manifest_key"}
    for path in _product_sources():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        where = path.relative_to(SRC).as_posix()
        for node in ast.walk(tree):
            if isinstance(node, ast.Name | ast.Attribute):
                name = node.id if isinstance(node, ast.Name) else node.attr
                assert name not in banned_calls, f"{where}:{node.lineno} uses {name}"
        docstrings = {
            id(node.value)
            for node in ast.walk(tree)
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
        }
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Constant)
                and isinstance(node.value, str)
                and id(node) not in docstrings
            ):
                if not where.startswith("testing/"):  # test support only observes counts
                    assert "interventions.json" not in node.value, f"{where}:{node.lineno}"
                if node.value.startswith("SCENARIO#") and not _is_read_only(where):
                    pytest.fail(f"{where}:{node.lineno} names a SCENARIO# key")
            if isinstance(node, ast.JoinedStr) and node.values:
                head = node.values[0]
                if isinstance(head, ast.Constant) and isinstance(head.value, str):
                    if head.value.startswith("SCENARIO#") and not _is_read_only(where):
                        pytest.fail(f"{where}:{node.lineno} builds a SCENARIO# key")


# Modules that may build a SCENARIO#<id> key, for a GetItem only (resolve_source reads the
# version; it never writes it). The fakes seed version items for tests.
_READ_ONLY_SCENARIO_KEYS = {"api/admission.py", "testing/fakes.py"}


def _is_read_only(where: str) -> bool:
    return where in _READ_ONLY_SCENARIO_KEYS


def _boto3_clients(tree: ast.AST) -> list[tuple[str, int]]:
    """Service names of ``boto3.client("<service>")`` calls."""
    found: list[tuple[str, int]] = []
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "client"
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == "boto3"
        ):
            arg = node.args[0] if node.args else None
            name = arg.value if isinstance(arg, ast.Constant) else "<dynamic>"
            found.append((str(name), node.lineno))
    return found


def test_agentcore_client_only_in_worker_invoke_and_ssm_only_in_agent_and_tools() -> None:
    """1.9: only ``worker/invoke.py`` builds a ``bedrock-agentcore`` client. 12.1, 11.6: under
    ``agent/`` and ``tools/`` the one boto3 client is SSM (the API base URL)."""
    for path in _product_sources():
        where = path.relative_to(SRC).as_posix()
        for service, line in _boto3_clients(ast.parse(path.read_text(encoding="utf-8"))):
            if service == "bedrock-agentcore":
                # The AI Helper lists and deletes its own memory records (helper/memory).
                assert where in {"worker/invoke.py", "helper/entrypoint.py"}, f"{where}:{line}"
            if where.startswith(("agent/", "tools/")):
                assert service == "ssm", f"{where}:{line} creates a {service} client"
