"""Test support: run the real ``build_artifacts`` for a SUMO property case in a fresh directory.

Uses the real od2trips and duarouter from the pinned eclipse-sumo wheel; nothing is faked.
"""

import tempfile
import time
from pathlib import Path

from simtj_demand.conftest import FixtureNetwork
from simtj_demand.pipeline import BuildOutputs, build_artifacts
from simtj_demand.sumo_tools import SubprocessToolRunner
from simtj_demand.testing.strategies import SumoDemandCase

_DEADLINE_SECONDS = 120


def build_case(case: SumoDemandCase, network: FixtureNetwork) -> BuildOutputs:
    """Build the case in a temporary working directory that is removed afterwards."""
    with tempfile.TemporaryDirectory(prefix="simtj-demand-") as tmp:
        return build_artifacts(
            case.request,
            case.effective,
            network.net_path,
            runner=SubprocessToolRunner(),
            workdir=Path(tmp) / "work",
            deadline=time.monotonic() + _DEADLINE_SECONDS,
            graph=network.graph,
        )
