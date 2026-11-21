"""The per-task context: what ``task.py`` and ``cli.py`` read from the environment or arguments
and hand to ``execute_run`` (design "Sumo_Runner pipeline")."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Final

OVERLAP_ENV: Final[str] = "SIMTJ_OVERLAP_UPLOAD"
_TRUE: Final[frozenset[str]] = frozenset({"1", "true"})
_FALSE: Final[frozenset[str]] = frozenset({"0", "false"})


def overlap_upload_from_env(env: Mapping[str, str]) -> bool | None:
    """``SIMTJ_OVERLAP_UPLOAD``: ``1``/``true`` (default when unset) overlaps the trajectory upload
    with the simulation, ``0``/``false`` uploads sequentially after SUMO (case-insensitive).
    Any other value returns ``None``: a configuration error."""
    raw = env.get(OVERLAP_ENV)
    if raw is None:
        return True
    value = raw.strip().lower()
    if value in _TRUE:
        return True
    if value in _FALSE:
        return False
    return None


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
    overlap_upload: bool = True
