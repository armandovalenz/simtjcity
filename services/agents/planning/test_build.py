"""Packaging tests (task 13.3; Requirement 14.9).

``build.py`` runs twice into temporary directories. It needs ``uv`` and the aarch64 wheels of
the locked dependencies, which ``uv`` reads from its cache or downloads from the package index;
no AWS call is made and nothing is uploaded.
"""

import ast
import hashlib
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
HANDLERS = {
    "planning-api.zip": "simtj_planning_agent/api/handler.py",
    "planning-worker.zip": "simtj_planning_agent/worker/handler.py",
}


@pytest.fixture(scope="module")
def builds(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Path]:
    outs = []
    for n in (1, 2):
        out = tmp_path_factory.mktemp(f"build{n}")
        subprocess.run(
            [sys.executable, str(HERE / "build.py"), "--out", str(out)], check=True, timeout=600
        )
        outs.append(out)
    return outs[0], outs[1]


def test_both_zips_hold_their_handler_and_the_wording_data(builds: tuple[Path, Path]) -> None:
    for name, handler in HANDLERS.items():
        with zipfile.ZipFile(builds[0] / name) as zf:
            names = set(zf.namelist())
            assert handler in names
            assert "simtj_planning_agent/data/banned-wording.json" in names
            wording = zf.read("simtj_planning_agent/data/banned-wording.json")
            fixture = HERE.parents[2] / "packages/contracts/fixtures/wording/banned-wording.json"
            assert wording == fixture.read_bytes()
            assert any(n.endswith("aarch64-linux-gnu.so") for n in names)  # arm64 wheels


def test_zips_hold_no_evals_testing_tests_or_agent_runtime(builds: tuple[Path, Path]) -> None:
    for name in HANDLERS:
        with zipfile.ZipFile(builds[0] / name) as zf:
            ours = [
                n
                for n in zf.namelist()
                if n.startswith(("simtj_planning_agent/", "simtj_contracts/"))
            ]
            assert not [n for n in ours if "/evals/" in n or "/testing/" in n or "/agent/" in n]
            assert not [n for n in ours if n.rsplit("/", 1)[-1].startswith("test_")]
            for module in ours:
                if not module.endswith(".py"):
                    continue
                tree = ast.parse(zf.read(module))
                for node in ast.walk(tree):
                    if isinstance(node, ast.Import | ast.ImportFrom):
                        mods = (
                            [a.name for a in node.names]
                            if isinstance(node, ast.Import)
                            else [node.module or ""]
                        )
                        for m in mods:
                            assert m.split(".")[0] not in ("strands", "httpx", "bedrock_agentcore")


def test_two_builds_are_byte_identical(builds: tuple[Path, Path]) -> None:
    for name in HANDLERS:
        first = hashlib.sha256((builds[0] / name).read_bytes()).hexdigest()
        second = hashlib.sha256((builds[1] / name).read_bytes()).hexdigest()
        assert first == second, name
