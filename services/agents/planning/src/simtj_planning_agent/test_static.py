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
