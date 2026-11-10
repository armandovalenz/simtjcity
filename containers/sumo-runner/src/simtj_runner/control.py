"""Run control: the SIGTERM flag and the wall-clock deadline (design "Sumo_Runner pipeline").

``SIGTERM`` only sets a flag. The pipeline and the engine read it at step boundaries and between
TraCI batches, so the process stops at a safe point, kills SUMO and exits ``143`` without a
manifest (6.8). The deadline is ``started_monotonic + max_runtime_seconds`` on the injected
clock; reaching it exits ``5`` (6.10).
"""

from __future__ import annotations

from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.ports import Clock


class RunTerminated(Exception):  # noqa: N818 - control flow, not an error
    """The task was told to stop (SIGTERM). No manifest, no failure report."""


class RunControl:
    def __init__(self, clock: Clock, started_monotonic: float, max_runtime_seconds: int) -> None:
        self._clock = clock
        self._deadline = started_monotonic + max_runtime_seconds
        self._terminated = False

    @property
    def terminated(self) -> bool:
        return self._terminated

    def terminate(self) -> None:
        """Signal-handler safe: sets a flag and nothing else."""
        self._terminated = True

    def check(self) -> None:
        if self._terminated:
            raise RunTerminated
        if self._clock.monotonic() >= self._deadline:
            raise RunnerFailure(RunnerExit.TIMEOUT, "WALL_CLOCK_LIMIT")
