"""Runs the real Network_Preparer (``simtj_geoprep.task.prepare_network``) against the emulators.

Used only by the G2 flow test. S3 and DynamoDB are the real adapters pointed at DynamoDB Local
and MinIO through ``AWS_ENDPOINT_URL_*``. Two stated deviations from ``prepare-network``:

* SSM has no emulator, so the Limits_Parameter reads use a stand-in that reports every parameter
  as absent; the preparer then takes its documented defaults (maxNetworkEdges 20000,
  maxPreparationSeconds 900).
* The conversion settings are ``FIXTURE_SETTINGS`` (settingsVersion 1.1.0, maxUnreachableEdgeShare
  0.02), the human-approved fixture-only tolerance of risk R-01. The default settings reject the
  real Zona Rio network with TOPOLOGY_INVALID / UNREACHABLE_REGION (measured by this test before
  this change), so ``prepare-network`` itself cannot reach READY on this area.

The job comes from PROJECT_ID, CORRELATION_ID, JOB_ID and INPUT_KEY, as in the Fargate task.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

from simtj_geoprep.cli import FIXTURE_SETTINGS
from simtj_geoprep.store import ParameterNotFound, adapters_from_environ
from simtj_geoprep.task import DEFAULT_FIXTURE_DIR, PrepJob, PrepPorts, SystemClock, prepare_network


class NoSsmParams:
    """Stand-in for SSM (not emulated here): every parameter is absent."""

    def get(self, name: str) -> str:
        raise ParameterNotFound(name)


def run() -> int:
    env = os.environ
    blob, db, _ssm = adapters_from_environ(env)
    with tempfile.TemporaryDirectory(prefix="simtj-prep-") as directory:
        job = PrepJob(
            project_id=env["PROJECT_ID"],
            area_id=env["JOB_ID"],
            correlation_id=env["CORRELATION_ID"],
            input_key=env["INPUT_KEY"],
            fixture_dir=Path(env.get("SIMTJ_FIXTURE_DIR", DEFAULT_FIXTURE_DIR)),
            work_dir=Path(directory),
        )
        outcome = prepare_network(
            job,
            PrepPorts(blob, db, NoSsmParams()),
            FIXTURE_SETTINGS,
            SystemClock(),
            # Emulator harness only: SSM is not emulated, so the dev limits default is intended.
            # The production task entry point never passes local=True.
            local=True,
        )
    return outcome.exit_code


if __name__ == "__main__":
    sys.exit(run())
