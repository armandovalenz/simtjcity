"""SUMO stderr handling: classification and the task-log tail (SL-17). No SUMO needed."""

from __future__ import annotations

import io
import json
from pathlib import Path

import pytest

from simtj_runner.engine import SUMO_STDERR_FILE
from simtj_runner.logging import JsonLogger
from simtj_runner.sumo_diagnostics import is_signal_load_error, log_tool_stderr, read_stderr


@pytest.mark.parametrize(
    "text",
    [
        "Error: No initial signal plan loaded for tls '682887788'.\nQuitting (on error).",
        "Error: The tls '5' is not known.",
        "Error: Invalid tlLogic phase in tls.add.xml.",
    ],
)
def test_signal_load_errors_are_recognised(text: str) -> None:
    assert is_signal_load_error(text)


@pytest.mark.parametrize(
    "text",
    [
        "",
        "Error: Vehicle 'v1' has no valid route.\nQuitting (on error).",
        "Warning: Teleporting vehicle 'v2'; collision.",
        "Error: Could not open output file 'fcd.xml'.",
    ],
)
def test_other_sumo_errors_stay_runtime_failures(text: str) -> None:
    assert not is_signal_load_error(text)


def test_read_stderr_is_empty_without_a_file_and_bounded_with_one(tmp_path: Path) -> None:
    assert read_stderr(tmp_path) == ""
    (tmp_path / SUMO_STDERR_FILE).write_text("x\n" * 400_000 + "last line\n")
    text = read_stderr(tmp_path)
    assert len(text) <= 256 * 1024 and text.endswith("last line\n")


def test_the_tail_goes_to_stderr_with_paths_reduced_and_one_log_line(
    capsys: pytest.CaptureFixture[str],
) -> None:
    sink = io.StringIO()
    lines = [f"line {i}" for i in range(30)] + ["Error: cannot read /work/run-1/tls.add.xml"]
    log_tool_stderr(
        "\n".join(lines),
        JsonLogger(stream=sink),
        run_id="run-01m8pmmnda2r88bgzypzsb3n4n",
        correlation_id="5d103ebe-d0b9-40b9-814f-a62d12107443",
    )
    err = capsys.readouterr().err.splitlines()
    assert len(err) == 20 and err[-1] == "Error: cannot read tls.add.xml"
    entry = json.loads(sink.getvalue())
    assert entry["message"] == "runner.tool.stderr" and "line 0" not in sink.getvalue()


def test_an_empty_stderr_logs_nothing(capsys: pytest.CaptureFixture[str]) -> None:
    sink = io.StringIO()
    log_tool_stderr("  \n", JsonLogger(stream=sink), run_id="run-a", correlation_id="c")
    assert capsys.readouterr().err == "" and sink.getvalue() == ""
