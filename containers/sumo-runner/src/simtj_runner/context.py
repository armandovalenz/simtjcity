"""The per-task context: what ``task.py`` and ``cli.py`` read from the environment or arguments
and hand to ``execute_run`` (design "Sumo_Runner pipeline")."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class RunContext:
    run_id: str
    correlation_id: str
    run_input_manifest_key: str
    output_prefix: str
    max_runtime_seconds: int
    started_monotonic: float
    env_name: str
    project_id: str
    work_dir: Path
    pinned_sumo_version: str
