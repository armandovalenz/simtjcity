"""``SIMTJ_OVERLAP_UPLOAD`` is parsed strictly, in one place, and defaults on."""

from __future__ import annotations

import io
import json
from pathlib import Path

import pytest

from simtj_runner.cli import LOCAL_RUN_FILE, run_local
from simtj_runner.context import OVERLAP_ENV, overlap_upload_from_env
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.logging import JsonLogger
from simtj_runner.task import REQUIRED_ENV, context_from_env


def _env(**extra: str) -> dict[str, str]:
    env = {name: "x" for name in REQUIRED_ENV}
    env.update(
        RUN_ID="run-abc",
        OUTPUT_PREFIX="projects/prj-a/runs/run-abc/outputs/",
        MAX_RUNTIME_SECONDS="60",
    )
    env.update(extra)
    return env


def test_unset_means_on() -> None:
    ctx = context_from_env(_env(), 0.0)
    assert ctx is not None and ctx.overlap_upload is True


@pytest.mark.parametrize(
    ("value", "expected"),
    [("1", True), ("true", True), ("TRUE", True), ("0", False), ("false", False), ("False", False)],
)
def test_accepted_values(value: str, expected: bool) -> None:
    assert overlap_upload_from_env({OVERLAP_ENV: value}) is expected
    ctx = context_from_env(_env(**{OVERLAP_ENV: value}), 0.0)
    assert ctx is not None and ctx.overlap_upload is expected


@pytest.mark.parametrize("value", ["", "yes", "off", "2", "no", "on", "disabled"])
def test_anything_else_is_a_configuration_error(value: str) -> None:
    assert overlap_upload_from_env({OVERLAP_ENV: value}) is None
    assert context_from_env(_env(**{OVERLAP_ENV: value}), 0.0) is None


def test_run_local_rejects_an_invalid_value_before_any_work(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Local_Runner_Mode: a bad switch exits ``INPUT_MISSING`` before the run item is created,
    so a corrected rerun is not blocked by a run item stuck in ``QUEUED``."""
    inputs, out = tmp_path / "inputs", tmp_path / "out"
    inputs.mkdir()
    out.mkdir()
    (inputs / LOCAL_RUN_FILE).write_text(
        json.dumps(
            {
                "runId": "run-abc",
                "projectId": "prj-a",
                "correlationId": "11111111-2222-3333-4444-555555555555",
                "runInputManifestKey": "projects/prj-a/runs/run-abc/inputs/run-input.json",
                "outputPrefix": "projects/prj-a/runs/run-abc/outputs/",
                "maxRuntimeSeconds": "60",
            }
        )
    )
    monkeypatch.setenv(OVERLAP_ENV, "yes")
    monkeypatch.setenv("SIMTJ_PINNED_SUMO_VERSION", "1.0.0")
    stream = io.StringIO()
    code = run_local(inputs=inputs, out=out, engine_name="fake", log=JsonLogger(stream=stream))
    assert code is RunnerExit.INPUT_MISSING
    assert not (out / "run-item.json").exists()
    assert list(out.iterdir()) == []  # no events.jsonl, no work directory either
