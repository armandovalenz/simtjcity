"""The overlapped trajectory upload through the whole pipeline (real netconvert and duarouter;
the engine is the LABELLED FAKE, so no SUMO simulation is claimed here). The real-SUMO
``test_runner_sumo.py`` tests also run with the overlap on, which is the default."""

from __future__ import annotations

import io
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from simtj_runner import trajectory_upload
from simtj_runner.checksums import sha256_checksum
from simtj_runner.cli import build_inputs, run_local
from simtj_runner.clock import SystemClock
from simtj_runner.context import OVERLAP_ENV
from simtj_runner.control import RunControl
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.logging import JsonLogger
from simtj_runner.test_runner_sumo import _terminating
from simtj_runner.testing.zona_rio import FIXTURE

pytestmark = pytest.mark.sumo


@pytest.fixture(scope="module")
def inputs(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, dict[str, str]]:
    root = tmp_path_factory.mktemp("overlap-inputs")
    info = build_inputs(
        fixture=FIXTURE,
        patch_set="EMPTY",
        seed=42,
        duration_seconds=3600,
        telemetry=False,
        out=root,
    )
    return root, info


def _run(
    inputs: tuple[Path, dict[str, str]],
    out: Path,
    monkeypatch: pytest.MonkeyPatch,
    *,
    overlap: bool,
    control: RunControl | None = None,
) -> tuple[RunnerExit, list[dict[str, Any]]]:
    monkeypatch.setenv("SIMTJ_ALLOW_FAKE_ENGINE", "1")
    monkeypatch.setenv(OVERLAP_ENV, "1" if overlap else "0")
    stream = io.StringIO()
    code = run_local(
        inputs=inputs[0],
        out=out,
        engine_name="fake",
        log=JsonLogger(stream=stream),
        control=control,
    )
    return code, [json.loads(line) for line in stream.getvalue().splitlines()]


def _objects(out: Path, info: dict[str, str]) -> dict[str, bytes]:
    root = out / info["outputPrefix"]
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}


def _without_timings(manifest: bytes) -> dict[str, Any]:
    document = json.loads(manifest)
    document.pop("stageTimings")
    return document  # type: ignore[no-any-return]


def _steps(lines: list[dict[str, Any]]) -> set[str]:
    return {line["step"] for line in lines if "step" in line}


def _sequential_reference(
    inputs: tuple[Path, dict[str, str]], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> dict[str, bytes]:
    code, lines = _run(inputs, tmp_path / "sequential", monkeypatch, overlap=False)
    assert code is RunnerExit.OK
    assert "traj_sequential" in _steps(lines) and "traj_drain" not in _steps(lines)
    return _objects(tmp_path / "sequential", inputs[1])


def _assert_same_run(got: dict[str, bytes], reference: dict[str, bytes]) -> None:
    assert sorted(got) == sorted(reference)
    for name, body in reference.items():
        if name == "manifest.json":
            assert _without_timings(got[name]) == _without_timings(body)
        else:
            assert sha256_checksum(got[name]) == sha256_checksum(body), name


def test_overlapped_and_sequential_runs_write_identical_objects(
    inputs: tuple[Path, dict[str, str]], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    reference = _sequential_reference(inputs, tmp_path, monkeypatch)
    code, lines = _run(inputs, tmp_path / "overlapped", monkeypatch, overlap=True)
    assert code is RunnerExit.OK
    assert {"traj_drain", "traj_parse_total", "traj_encode_total", "traj_put_total"} <= _steps(
        lines
    )
    assert "traj_fallback" not in _steps(lines)  # the worker path really ran
    _assert_same_run(_objects(tmp_path / "overlapped", inputs[1]), reference)


def test_a_failing_worker_falls_back_and_the_run_is_still_identical(
    inputs: tuple[Path, dict[str, str]],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reference = _sequential_reference(inputs, tmp_path, monkeypatch)
    original = trajectory_upload.OverlappedTrajectoryUpload.__init__

    # Reads its config line first, so the exit is never a broken pipe on the config write; that
    # case is also WORKER_EXIT now (test_overlap_upload), but this test does not depend on it.
    failing = "import sys; sys.stdin.readline(); raise SystemExit(3)"

    def broken(self: Any, **kwargs: Any) -> None:
        original(self, **{**kwargs, "worker_command": [sys.executable, "-c", failing]})

    monkeypatch.setattr(trajectory_upload.OverlappedTrajectoryUpload, "__init__", broken)
    code, lines = _run(inputs, tmp_path / "fallback", monkeypatch, overlap=True)
    assert code is RunnerExit.OK and "traj_fallback" in _steps(lines)
    fallback = next(line for line in lines if line.get("step") == "traj_fallback")
    assert fallback["outcome"] == "WORKER_EXIT" and fallback["count"] == 3
    _assert_same_run(_objects(tmp_path / "fallback", inputs[1]), reference)


def test_a_slow_worker_is_waited_for_and_the_run_is_still_identical(
    inputs: tuple[Path, dict[str, str]],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reference = _sequential_reference(inputs, tmp_path, monkeypatch)
    original = trajectory_upload.OverlappedTrajectoryUpload.__init__
    lag = (
        "import time; time.sleep(2)\n"
        "from simtj_runner.trajectory_worker import main\n"
        "raise SystemExit(main())\n"
    )

    def slow(self: Any, **kwargs: Any) -> None:
        original(self, **{**kwargs, "worker_command": [sys.executable, "-c", lag]})

    monkeypatch.setattr(trajectory_upload.OverlappedTrajectoryUpload, "__init__", slow)
    code, lines = _run(inputs, tmp_path / "slow", monkeypatch, overlap=True)
    assert code is RunnerExit.OK and "traj_fallback" not in _steps(lines)
    _assert_same_run(_objects(tmp_path / "slow", inputs[1]), reference)


def test_sigterm_during_the_simulation_kills_the_worker_and_writes_no_manifest(
    inputs: tuple[Path, dict[str, str]],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from unittest import mock

    from simtj_runner.engine import FakeEngine

    started: list[subprocess.Popen[bytes]] = []
    real_popen = subprocess.Popen

    def recording(*args: Any, **kwargs: Any) -> subprocess.Popen[bytes]:
        proc = real_popen(*args, **kwargs)
        if "simtj_runner.trajectory_worker" in args[0]:
            started.append(proc)
        return proc

    clock = SystemClock()
    control = RunControl(clock, clock.monotonic(), 3600)
    monkeypatch.setattr(trajectory_upload.subprocess, "Popen", recording)
    with mock.patch.object(FakeEngine, "run", _terminating(FakeEngine, control)):
        code, _lines = _run(inputs, tmp_path / "term", monkeypatch, overlap=True, control=control)
    assert code is RunnerExit.TERMINATED
    assert not (tmp_path / "term" / inputs[1]["outputPrefix"] / "manifest.json").exists()
    assert len(started) == 1 and started[0].poll() is not None  # the worker is gone
