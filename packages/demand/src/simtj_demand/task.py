"""Fargate entrypoint of the Demand_Builder (task 12.5, design "Fargate entrypoint").

``python -m simtj_demand.task`` reads the state machine overrides and the task definition
environment, runs ``run_build`` and exits:

* **0** when the builder wrote a terminal Demand_Build status (``READY`` or ``FAILED``) or found
  the build already terminal;
* **1** when no terminal status could be written (for example DynamoDB is unreachable).

``SIGTERM`` (task stop or timeout) is turned into ``BuilderError("DEMAND_BUILD_TIMEOUT")`` raised
once in the main thread. The tool runner kills the tool's process group when it sees any
exception, and ``run_build`` / ``persist`` then take the designed failure paths: before the
``demandRevisionId`` exists, the guarded ``DBUILD -> FAILED``; afterwards, delete uploads, write
the ``FAILED`` Demand_Pointer, then ``DBUILD -> FAILED``. The signal fires at most once, so cleanup
is not interrupted. The working directory is a fresh ``tempfile.mkdtemp()``, removed in ``finally``.

Everything it builds is synthetic demand. No value read from the environment is logged.
"""

from __future__ import annotations

import os
import shutil
import signal
import sys
import tempfile
import time
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from types import FrameType
from typing import Final

from simtj_contracts import demand_build_inputs_key
from ulid import ULID

from simtj_demand.aws_blobs import Boto3Blobs
from simtj_demand.aws_store import Boto3Store, demand_build_sk, project_pk
from simtj_demand.errors import BuilderError, to_build_failure
from simtj_demand.limits import load_limits
from simtj_demand.logging import JsonLogger
from simtj_demand.orchestrator import ACTIVE_STATUSES, Deps, JobInput, run_build
from simtj_demand.ports import Blobs, Clock, IdSource, Logger, Store
from simtj_demand.semantics import DemandLimits
from simtj_demand.sumo_tools import SubprocessToolRunner, ToolRunner, sumo_version

# State machine overrides (IR-010) and task definition environment (X-02).
ENV_PROJECT_ID: Final = "PROJECT_ID"
ENV_CORRELATION_ID: Final = "CORRELATION_ID"
ENV_JOB_ID: Final = "JOB_ID"
ENV_INPUT_KEY: Final = "INPUT_KEY"
ENV_ARTIFACT_BUCKET: Final = "ARTIFACT_BUCKET"
ENV_PROJECTS_TABLE: Final = "PROJECTS_TABLE"
ENV_LIMITS_PREFIX: Final = "LIMITS_PARAMETER_PREFIX"
ENV_BICYCLE: Final = "SIMTJ_DEMAND_BICYCLE"

REQUIRED_ENV: Final = (
    ENV_PROJECT_ID,
    ENV_CORRELATION_ID,
    ENV_JOB_ID,
    ENV_INPUT_KEY,
    ENV_ARTIFACT_BUCKET,
    ENV_PROJECTS_TABLE,
    ENV_LIMITS_PREFIX,
)


class SystemClock:
    """The real wall clock (contract form, milliseconds, UTC) and monotonic clock."""

    def now(self) -> str:
        moment = datetime.now(UTC)
        return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"

    def monotonic(self) -> float:
        return time.monotonic()


class UlidIdSource:
    """Real identifiers: ``demand-`` + lowercase ULID, and UUID v4 correlation IDs."""

    def new_demand_revision_id(self) -> str:
        return "demand-" + str(ULID()).lower()

    def new_correlation_id(self) -> str:
        return str(uuid.uuid4())


@dataclass(frozen=True)
class TaskPorts:
    """Everything ``run_task`` needs besides the Projects_Table store."""

    blobs: Blobs
    runner: ToolRunner
    clock: Clock
    ids: IdSource
    limits: Callable[[], DemandLimits]
    sumo_version: Callable[[], str]


def aws_store(env: Mapping[str, str]) -> Store:
    return Boto3Store(table_name=env[ENV_PROJECTS_TABLE])


def aws_ports(env: Mapping[str, str]) -> TaskPorts:
    """The real adapters. Region and credentials come from the standard boto3 chain."""
    process_env = dict(os.environ)
    return TaskPorts(
        blobs=Boto3Blobs(bucket=env[ENV_ARTIFACT_BUCKET]),
        runner=SubprocessToolRunner(),
        clock=SystemClock(),
        ids=UlidIdSource(),
        limits=lambda: load_limits(env[ENV_LIMITS_PREFIX]),
        sumo_version=lambda: sumo_version(process_env),
    )


class Terminator:
    """SIGTERM handler: raises ``DEMAND_BUILD_TIMEOUT`` once, then ignores further signals."""

    def __init__(self) -> None:
        self.fired = False
        self.disarmed = False

    def handle(self, signum: int, frame: FrameType | None) -> None:
        del signum, frame
        if self.fired or self.disarmed:
            return
        self.fired = True
        raise BuilderError("DEMAND_BUILD_TIMEOUT")


def _write_failed(store: Store, project_id: str, job_id: str, err: BuilderError) -> bool:
    """Guarded ``DBUILD -> FAILED`` (``SET`` only). ``True`` when no exception occurred."""
    try:
        store.update_status(
            project_pk(project_id),
            demand_build_sk(job_id),
            "FAILED",
            ACTIVE_STATUSES,
            {"failure": to_build_failure(err)},
        )
    except Exception:  # noqa: BLE001 - the caller turns this into exit code 1
        return False
    return True


def _remove_workdir(path: Path) -> None:
    shutil.rmtree(path, ignore_errors=True)


def run_task(
    env: Mapping[str, str],
    *,
    store_factory: Callable[[Mapping[str, str]], Store] = aws_store,
    ports_factory: Callable[[Mapping[str, str]], TaskPorts] = aws_ports,
    logger_factory: Callable[[str], Logger] = JsonLogger,
    mkdtemp: Callable[[], str] = tempfile.mkdtemp,
    install_signals: bool = True,
) -> int:
    """Run one Demand_Build; returns the process exit code (see the module docstring)."""
    correlation_id = env.get(ENV_CORRELATION_ID) or str(uuid.uuid4())
    logger = logger_factory(correlation_id)
    project_id, job_id = env.get(ENV_PROJECT_ID), env.get(ENV_JOB_ID)
    if not project_id or not job_id or not env.get(ENV_PROJECTS_TABLE):
        # No Demand_Build can be identified or reached, so no status can be written.
        logger.log("ERROR", "demand.build.failed", errorCode="INTERNAL_ERROR")
        return 1
    base = {"projectId": project_id}

    try:
        store = store_factory(env)
    except Exception:  # noqa: BLE001
        logger.log("ERROR", "demand.build.failed", **base, errorCode="INTERNAL_ERROR")
        return 1

    def fail(err: BuilderError) -> int:
        logger.log("ERROR", "demand.build.failed", **base, errorCode=err.code)
        return 0 if _write_failed(store, project_id, job_id, err) else 1

    # Anything missing or inconsistent is a deployment error, not a user error.
    if any(not env.get(name) for name in REQUIRED_ENV):
        return fail(BuilderError("INTERNAL_ERROR"))
    expected_key = demand_build_inputs_key(project_id=project_id, demand_build_id=job_id)
    if env[ENV_INPUT_KEY] != expected_key:
        return fail(BuilderError("INTERNAL_ERROR"))

    workdir = Path(mkdtemp())
    terminator = Terminator()
    previous = None
    try:
        if install_signals:
            previous = signal.signal(signal.SIGTERM, terminator.handle)
        try:
            ports = ports_factory(env)
            limits = ports.limits()
            deps = Deps(
                store=store,
                blobs=ports.blobs,
                runner=ports.runner,
                clock=ports.clock,
                ids=ports.ids,
                logger=logger,
                limits=limits,
                workdir=workdir,
                sumo_version=ports.sumo_version,
                bicycle_enabled=env.get(ENV_BICYCLE) == "1",
            )
            job = JobInput(
                project_id=project_id,
                demand_build_id=job_id,
                input_key=env[ENV_INPUT_KEY],
                correlation_id=correlation_id,
            )
            run_build(job, deps)  # READY, FAILED or SKIPPED: a terminal status exists
        except BuilderError as err:
            return fail(err)
        except Exception:  # noqa: BLE001 - never leak the cause; INTERNAL_ERROR is recorded
            return fail(BuilderError("INTERNAL_ERROR"))
        return 0
    finally:
        terminator.disarmed = True
        if previous is not None:
            signal.signal(signal.SIGTERM, previous)
        _remove_workdir(workdir)


def main() -> int:
    return run_task(os.environ)


if __name__ == "__main__":
    sys.exit(main())
