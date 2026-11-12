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


# -- additions for the Evaluation_Worker (task 11.12) -----------------------------------------
def _production_sources() -> list[Path]:
    return [p for p in _non_test_sources() if "testing" not in p.relative_to(SRC).parts]


def test_bedrock_agentcore_client_is_created_only_in_worker_invoke() -> None:
    for path in _production_sources():
        text = path.read_text()
        creates = 'client("bedrock-agentcore"' in text.replace("\n", "").replace(" ", "")
        creates = creates or re.search(r"client\(\s*\"bedrock-agentcore\"", text) is not None
        relative = path.relative_to(SRC).as_posix()
        assert not creates or relative == "worker/invoke.py", (
            f"{relative} creates the runtime client"
        )


def test_delete_is_called_only_from_the_persist_cleanup_function() -> None:
    callers: list[tuple[str, str]] = []
    for path in _production_sources():
        tree = ast.parse(path.read_text())
        for function in ast.walk(tree):
            if not isinstance(function, ast.FunctionDef | ast.AsyncFunctionDef):
                continue
            for node in ast.walk(function):
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                    if node.func.attr in ("delete", "delete_object"):
                        callers.append((path.relative_to(SRC).as_posix(), function.name))
    assert sorted(set(callers)) == [
        ("api/store.py", "delete"),  # the boto3 adapter's own implementation
        ("worker/persist.py", "_delete_own_artifact"),
    ]


def test_no_module_writes_scenario_comparison_or_run_keys() -> None:
    for path in _production_sources():
        text = path.read_text()
        relative = path.relative_to(SRC).as_posix()
        assert "SCENARIO#" not in text and "RUN#" not in text, f"{relative}: foreign key (13.2)"
        if relative.startswith("worker/"):
            assert "COMPARISON#" not in text and "comparison_pk" not in text, relative


# -- additions for the Evaluation_Agent runtime (task 13.6) -------------------------------------
def test_boto3_under_agent_and_tools_is_only_the_ssm_base_url_read() -> None:
    for path in _production_sources():
        relative = path.relative_to(SRC).as_posix()
        if not relative.startswith(("agent/", "tools/")):
            continue
        text = path.read_text()
        uses_aws = "boto3" in text or "botocore" in text
        assert not uses_aws or relative == "agent/app.py", f"{relative}: AWS SDK in the runtime"
    app_text = (SRC / "agent" / "app.py").read_text()
    clients = re.findall(r"boto3\.client\(([^)]*)\)", app_text)
    assert clients == ['"ssm"'], clients  # no S3 and no DynamoDB client (13.1)
