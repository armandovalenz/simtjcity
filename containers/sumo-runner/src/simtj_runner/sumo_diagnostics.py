"""What the runner does with SUMO's own stderr when the simulation fails to run.
The engine writes SUMO's stderr to ``sumo.stderr.log`` in the work directory. On a failure the
pipeline reads it here: the tail goes to the task's stderr (paths reduced to base names) and one
``runner.tool.stderr`` log line marks it. The text itself never reaches a message, an event, a
Run item or a report. The only thing taken from it is a classification: a SUMO load error that
names a traffic signal program is caused by the patch set (exit 3), not by the runtime (exit 4).
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Final

from simtj_runner.engine import SUMO_STDERR_FILE as STDERR_FILE
from simtj_runner.logging import JsonLogger, tool_stderr_tail

_MAX_READ_BYTES: Final[int] = 256 * 1024
# SUMO 1.28 load errors for an additional ``tlLogic`` that does not fit the network. The first is
# what a program for an ID that is not a traffic light of the network produces.
_SIGNAL_LOAD_ERRORS: Final[tuple[re.Pattern[str], ...]] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"no initial signal plan loaded for tls",
        r"\btls\b.*\b(?:is )?(?:not known|unknown|not found)\b",
        r"\btlLogic\b.*\b(?:invalid|mismatch|not|error)",
        r"\bmismatching (?:phase|state|signal)",
        r"\btls\.add\.xml\b",
    )
)


def read_stderr(work: Path) -> str:
    """The tail end of SUMO's stderr file, or ``""`` when there is none."""
    try:
        with (work / STDERR_FILE).open("rb") as handle:
            handle.seek(0, 2)
            size = handle.tell()
            handle.seek(max(0, size - _MAX_READ_BYTES))
            return handle.read().decode("utf-8", errors="replace")
    except OSError:
        return ""


def is_signal_load_error(stderr: str) -> bool:
    """True when SUMO's stderr is a load error about a traffic signal program."""
    return any(
        pattern.search(line) for line in stderr.splitlines() for pattern in _SIGNAL_LOAD_ERRORS
    )


def log_tool_stderr(stderr: str, log: JsonLogger, *, run_id: str, correlation_id: str) -> None:
    """Task log only: the stderr tail to stderr, one ``runner.tool.stderr`` line to the log."""
    if not stderr.strip():
        return
    sys.stderr.write(tool_stderr_tail(stderr) + "\n")
    log.log("ERROR", "runner.tool.stderr", runId=run_id, correlationId=correlation_id)
