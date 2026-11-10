"""Runner_Exit_Code and its failure mapping (design "Runner_Exit_Code and failure mapping").

The Run_Finalizer (TypeScript) owns the mapping of a container exit code to a failure
category (``mapExitCode``); this module is the runner's side of the same table, so the code a
runner exits with and the category its failure report names agree.
"""

from __future__ import annotations

from enum import IntEnum
from typing import Final


class RunnerExit(IntEnum):
    """Process exit codes of ``python -m simtj_runner.task``."""

    OK = 0
    GENERIC = 1  # unexpected crash; the finalizer maps any unlisted code to SUMO_ERROR
    INPUT_MISSING = 2
    VALIDATION_FAILED = 3
    SUMO_ERROR = 4
    TIMEOUT = 5
    INFRASTRUCTURE_ERROR = 6
    TERMINATED = 143  # SIGTERM: stopped on purpose, no manifest written


# Exit -> FailureCategory (requirement 5.2) for the exits that carry a runner-failure.json.
CATEGORY_BY_EXIT: Final[dict[RunnerExit, str]] = {
    RunnerExit.INPUT_MISSING: "INPUT_MISSING",
    RunnerExit.VALIDATION_FAILED: "VALIDATION_FAILED",
    RunnerExit.SUMO_ERROR: "SUMO_ERROR",
    RunnerExit.TIMEOUT: "TIMEOUT",
    RunnerExit.INFRASTRUCTURE_ERROR: "INFRASTRUCTURE_ERROR",
}

# Exit -> default ErrorCode from ERROR_CODE_TABLE (design table).
DEFAULT_CODE_BY_EXIT: Final[dict[RunnerExit, str]] = {
    RunnerExit.INPUT_MISSING: "INTERNAL_ERROR",
    RunnerExit.VALIDATION_FAILED: "VALIDATION_ERROR",
    RunnerExit.SUMO_ERROR: "INTERNAL_ERROR",
    RunnerExit.TIMEOUT: "SERVICE_UNAVAILABLE",
    RunnerExit.INFRASTRUCTURE_ERROR: "SERVICE_UNAVAILABLE",
}

# Exits 2 to 5 write runner-failure.json (``RunnerFailureReport.exitCode`` is 2..6 in the
# contract, but exit 6 is the upload path itself failing, so no report is attempted for it).
REPORTED_EXITS: Final[frozenset[RunnerExit]] = frozenset(
    {
        RunnerExit.INPUT_MISSING,
        RunnerExit.VALIDATION_FAILED,
        RunnerExit.SUMO_ERROR,
        RunnerExit.TIMEOUT,
    }
)


def failure_category(exit_code: int | None) -> str | None:
    """The FailureCategory of a container exit code; ``None`` for ``0`` (verify the outputs).

    Mirrors the finalizer's ``mapExitCode``: ``6`` and ``None`` are infrastructure errors and
    every other integer that is not ``0``, ``2``, ``3``, ``4``, ``5`` is a SUMO error.
    """
    if exit_code is None:
        return "INFRASTRUCTURE_ERROR"
    if exit_code == RunnerExit.OK:
        return None
    try:
        return CATEGORY_BY_EXIT[RunnerExit(exit_code)]
    except (ValueError, KeyError):
        return "SUMO_ERROR"
