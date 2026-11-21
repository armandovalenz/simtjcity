"""Tests for ``build.py`` (task 15.3, Requirements 5.3, 18.5; design EA-19).

The default tests build with ``--dependencies skip`` so CI needs no package index. The full
install (``uv pip install --python-platform aarch64-manylinux2014``) needs network access to the
index; its test runs only when ``SIMTJ_BUILD_INSTALL_TESTS=1`` and is reported as skipped otherwise.
"""

import importlib.util
import os
import subprocess
import sys
import zipfile
from pathlib import Path
from types import ModuleType

import pytest

from simtj_evaluation_agent.versions import (
    PROMPT_VERSION,
    TOOL_SET_VERSION,
    compute_prompt_version,
)

BUILD_PY = Path(__file__).resolve().parents[2] / "build.py"


def load_build() -> ModuleType:
    spec = importlib.util.spec_from_file_location("simtj_evaluation_build", BUILD_PY)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def built(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Path]:
    build = load_build()
    first = tmp_path_factory.mktemp("build-one")
    second = tmp_path_factory.mktemp("build-two")
    build.build(first, "skip")
    build.build(second, "skip")
    return first, second


def names(path: Path) -> list[str]:
    with zipfile.ZipFile(path) as archive:
        return archive.namelist()


@pytest.mark.parametrize("component", ["evaluation-api", "evaluation-worker"])
def test_each_zip_holds_its_handler_module_and_the_packaged_data(
    built: tuple[Path, Path], component: str
) -> None:
    listed = set(names(built[0] / f"{component}.zip"))
    handler = "api" if component == "evaluation-api" else "worker"
    assert f"simtj_evaluation_agent/{handler}/handler.py" in listed
    for packaged in (
        "simtj_evaluation_agent/guard/banned-wording.json",
        "simtj_evaluation_agent/guard/sentences.json",
        "simtj_evaluation_agent/agent/prompts/system.v1.md",
        "simtj_contracts/__init__.py",
        "simtj_evaluation_agent/tools/specs.py",
    ):
        assert packaged in listed


@pytest.mark.parametrize("component", ["evaluation-api", "evaluation-worker"])
def test_no_dataset_fake_test_or_runtime_only_module_is_packaged(
    built: tuple[Path, Path], component: str
) -> None:
    for name in names(built[0] / f"{component}.zip"):
        parts = name.split("/")
        assert "evals" not in parts and "testing" not in parts, name
        assert not parts[-1].startswith("test_"), name
        assert name not in {
            "simtj_evaluation_agent/agent/app.py",
            "simtj_evaluation_agent/tools/toolset.py",
        }, name
        assert "strands" not in parts[0] and "bedrock_agentcore" not in parts[0]


def test_two_builds_are_byte_identical_with_sorted_entries_and_a_fixed_timestamp(
    built: tuple[Path, Path],
) -> None:
    for component in ("evaluation-api", "evaluation-worker"):
        first, second = (b / f"{component}.zip" for b in built)
        assert first.read_bytes() == second.read_bytes()
        with zipfile.ZipFile(first) as archive:
            infos = archive.infolist()
        assert [i.filename for i in infos] == sorted(i.filename for i in infos)
        assert {i.date_time for i in infos} == {(1980, 1, 1, 0, 0, 0)}


def test_versions_computed_from_the_zip_equal_the_source_tree_values(
    built: tuple[Path, Path],
) -> None:
    archive_path = built[0] / "evaluation-api.zip"
    with zipfile.ZipFile(archive_path) as archive:
        prompt = archive.read("simtj_evaluation_agent/agent/prompts/system.v1.md")
        sentences = archive.read("simtj_evaluation_agent/guard/sentences.json")
    assert compute_prompt_version(prompt, sentences) == PROMPT_VERSION
    # Import the packaged code itself (zipimport) and read the versions it computes.
    code = (
        "import sys, simtj_evaluation_agent.versions as v;"
        "print(v.__file__);print(v.PROMPT_VERSION);print(v.TOOL_SET_VERSION);"
        "print('strands' in sys.modules)"
    )
    env = {**os.environ, "PYTHONPATH": str(archive_path)}
    result = subprocess.run(  # noqa: S603 - fixed arguments, no shell
        [sys.executable, "-c", code], capture_output=True, text=True, check=True, env=env
    )
    file, prompt_version, tool_set_version, imported_strands = result.stdout.split("\n")[:4]
    assert file.startswith(str(archive_path))  # it really ran from the zip
    assert (prompt_version, tool_set_version) == (PROMPT_VERSION, TOOL_SET_VERSION)
    assert imported_strands == "False"


def test_both_handlers_import_from_the_zip_without_the_strands_sdk(
    built: tuple[Path, Path],
) -> None:
    code = (
        "import sys;"
        "import simtj_evaluation_agent.api.handler as a;"
        "import simtj_evaluation_agent.worker.handler as w;"
        "print(callable(a.lambda_handler), callable(w.lambda_handler));"
        "print(any(m.startswith(('strands', 'bedrock_agentcore')) for m in sys.modules))"
    )
    env = {**os.environ, "PYTHONPATH": str(built[0] / "evaluation-worker.zip")}
    result = subprocess.run(  # noqa: S603 - fixed arguments, no shell
        [sys.executable, "-c", code], capture_output=True, text=True, check=True, env=env
    )
    assert result.stdout.split("\n")[:2] == ["True True", "False"]


def test_lambda_requirements_are_pinned_and_leave_out_the_runtime_sdks() -> None:
    requirements = load_build().lambda_requirements()
    assert all("==" in r for r in requirements)
    prefixes = {r.split("==")[0] for r in requirements}
    assert {"boto3", "httpx", "pydantic", "python-ulid", "rfc8785"} <= prefixes
    assert not prefixes & {"strands-agents", "bedrock-agentcore"}
    assert not [r for r in requirements if r.startswith("simtj-")]


@pytest.mark.skipif(
    os.environ.get("SIMTJ_BUILD_INSTALL_TESTS") != "1",
    reason="needs network access to the package index (set SIMTJ_BUILD_INSTALL_TESTS=1)",
)
def test_full_build_vendors_arm64_wheels(tmp_path: Path) -> None:  # pragma: no cover
    build = load_build()
    build.build(tmp_path, "install")
    listed = names(tmp_path / "evaluation-api.zip")
    assert any("aarch64" in n and n.endswith(".so") for n in listed)  # pydantic_core for arm64
    assert (tmp_path / "evaluation-api.zip").stat().st_size < 50 * 1024 * 1024
