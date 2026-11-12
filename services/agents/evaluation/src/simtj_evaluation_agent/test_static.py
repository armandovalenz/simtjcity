"""Static checks over ``src/`` (tasks 1.2, 13.3, 13.4, 10.4, 10.5).

An AST and source scan: it fails as modules land if they break a package rule.
"""

import ast
import re
from pathlib import Path

SRC = Path(__file__).resolve().parent

# Pure-core modules (module checklist). Each must stay free of I/O and ambient state.
PURE_MODULES = (
    "limits.py",
    "versions.py",
    "access.py",
    "items.py",
    "api/admission.py",
    "api/evaluation_key.py",
    "api/idempotency.py",
    "api/view.py",
    "api/report_list.py",
    "worker/bundle.py",
    "worker/insufficient.py",
    "worker/consistency.py",
    "worker/context.py",
    "worker/policy.py",
    "tools/specs.py",
    "tools/shaping.py",
    "tools/caps.py",
    "tools/ledger.py",
    "guard/guard.py",
    "guard/checks.py",
    "models.py",
    "guard/overlay.py",
    "guard/findings.py",
    "guard/numeric.py",
    "guard/wording.py",
    "guard/sentences.py",
    "guard/limitations.py",
    "agent/budget.py",
    "agent/untrusted.py",
    "agent/volatile_ids.py",
)
BANNED_PURE_IMPORTS = ("boto3", "botocore", "httpx", "strands", "bedrock_agentcore", "time")

# Strings that name the planning runtime or its tools (13.3, 13.4).
PLANNING_NAMES = (
    "_planning",
    "planning-api",
    "planning-worker",
    "get_network_summary",
    "get_signal_programs",
    "get_transit_routes",
    "get_baseline_run_metrics",
)
REGION_LITERAL = re.compile(r"[a-z]{2}-[a-z]+-[0-9]")


def _sources() -> list[Path]:
    return sorted(p for p in SRC.rglob("*.py") if p.name != "test_static.py")


def _non_test_sources() -> list[Path]:
    return [p for p in _sources() if not p.name.startswith("test_")]


def _imported_modules(tree: ast.AST) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            names.add(node.module)
    return names


def test_no_planning_agent_import() -> None:
    for path in _sources():
        modules = _imported_modules(ast.parse(path.read_text()))
        offenders = [m for m in modules if m.split(".")[0] == "simtj_planning_agent"]
        assert not offenders, f"{path}: imports the planning agent (13.3)"
        assert "services/agents/planning" not in path.read_text()


def test_no_planning_names() -> None:
    for path in _non_test_sources():
        text = path.read_text()
        for name in PLANNING_NAMES:
            assert name not in text, f"{path}: names the planning runtime or tools: {name}"


def test_pure_core_has_no_ambient_imports() -> None:
    for relative in PURE_MODULES:
        path = SRC / relative
        if not path.exists():
            continue
        tree = ast.parse(path.read_text())
        for module in _imported_modules(tree):
            assert module.split(".")[0] not in BANNED_PURE_IMPORTS, f"{relative}: imports {module}"
        text = path.read_text()
        assert "os.environ" not in text, f"{relative}: reads os.environ"
        assert "datetime.now" not in text, f"{relative}: reads the wall clock"
        assert "utcnow" not in text, f"{relative}: reads the wall clock"
        assert "import os" not in text, f"{relative}: imports os"


def test_no_model_vendor_literal() -> None:
    for path in _non_test_sources():
        lowered = path.read_text().lower()
        assert "anthropic." not in lowered, f"{path}: model vendor literal (10.4)"
        assert "claude" not in lowered, f"{path}: model name literal (10.4)"


def test_no_region_literal() -> None:
    for path in _non_test_sources():
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                assert not REGION_LITERAL.search(node.value), f"{path}: region literal (10.5)"
