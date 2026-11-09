"""SUMO command-line tools: version check and a runner for ``netconvert`` and ``duarouter``.

Every tool runs without a shell, with an argument list, and its output is captured. Tool stderr
goes to the task's stderr only (its last lines, paths reduced to base names) and never into a
message, event or report (8.7, 15.5).
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from simtj_runner.errors import sumo_failure
from simtj_runner.logging import JsonLogger, tool_stderr_tail

_VERSION_RE: Final[re.Pattern[str]] = re.compile(
    r"^Eclipse SUMO \S+ (?:Version )?(\d+\.\d+\.\d+)\s*$", re.MULTILINE
)
TOOL_NAMES: Final[tuple[str, ...]] = ("sumo", "netconvert", "duarouter")


def parse_version(output: str) -> str | None:
    """``Eclipse SUMO sumo 1.28.0`` (or ``... Version 1.28.0``) -> ``1.28.0``."""
    match = _VERSION_RE.search(output)
    return match.group(1) if match else None


@dataclass(frozen=True)
class Tools:
    sumo: str
    netconvert: str
    duarouter: str
    log: JsonLogger

    @classmethod
    def from_path(cls, log: JsonLogger) -> Tools:
        """Resolve the three binaries. The ``bin`` directory of the running interpreter is
        searched first, so ``eclipse-sumo`` from the same environment wins."""
        search = str(Path(sys.executable).parent) + os.pathsep + os.environ.get("PATH", "")
        found = {name: shutil.which(name, path=search) for name in TOOL_NAMES}
        if not all(found.values()):
            raise sumo_failure("SUMO_VERSION_MISMATCH")
        return cls(found["sumo"] or "", found["netconvert"] or "", found["duarouter"] or "", log)

    def versions(self) -> dict[str, str | None]:
        result: dict[str, str | None] = {}
        for name in TOOL_NAMES:
            try:
                completed = subprocess.run(  # noqa: S603
                    [getattr(self, name), "--version"],
                    capture_output=True,
                    text=True,
                    timeout=60,
                    check=False,
                )
                result[name] = parse_version(completed.stdout)
            except (OSError, subprocess.SubprocessError):
                result[name] = None
        return result

    def run(
        self,
        binary: str,
        args: Sequence[str],
        *,
        cwd: Path,
        failure_key: str,
        run_id: str,
        correlation_id: str,
    ) -> None:
        """Run a tool; a non-zero exit raises exit ``4`` with ``failure_key``."""
        try:
            completed = subprocess.run(  # noqa: S603
                [binary, *args],
                cwd=cwd,
                capture_output=True,
                text=True,
                check=False,
                timeout=1800,
            )
        except (OSError, subprocess.SubprocessError):
            raise sumo_failure(failure_key) from None
        if completed.returncode != 0:
            sys.stderr.write(tool_stderr_tail(completed.stderr or completed.stdout) + "\n")
            self.log.log("ERROR", "runner.tool.stderr", runId=run_id, correlationId=correlation_id)
            raise sumo_failure(failure_key)
