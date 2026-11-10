"""SUMO binary presence check shared by every ``@pytest.mark.sumo`` test (16.5).

A missing binary is a failure, never a skip: a skipped SUMO test would pass a run that
never happened.
"""

from __future__ import annotations

import shutil
from collections.abc import Callable
from typing import Final

import pytest

REQUIRED_SUMO_BINARIES: Final[tuple[str, ...]] = ("sumo", "netconvert", "duarouter")


def require_sumo_binaries(
    which: Callable[[str], str | None] = shutil.which,
) -> dict[str, str]:
    """Return ``{name: path}`` for every required binary, or ``pytest.fail`` on the first gap."""
    found: dict[str, str] = {}
    for name in REQUIRED_SUMO_BINARIES:
        path = which(name)
        if path is None:
            pytest.fail(f"SUMO binary missing: {name}")
        found[name] = path
    return found
