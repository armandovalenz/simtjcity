"""Session fixtures for the sumo-runner tests."""

from __future__ import annotations

import pytest
from simtj_runner.sumo_binaries import require_sumo_binaries


@pytest.fixture(scope="session")
def sumo_binaries() -> dict[str, str]:
    """Used by every ``@pytest.mark.sumo`` test; fails (never skips) when a binary is absent."""
    return require_sumo_binaries()
