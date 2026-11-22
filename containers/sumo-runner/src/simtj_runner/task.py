"""Fargate entrypoint ``run`` (``python -m simtj_runner.task``): environment in, exit code out.

Reads ``RUN_ID``, ``CORRELATION_ID``, ``RUN_INPUT_MANIFEST_KEY``, ``OUTPUT_PREFIX`` and
``MAX_RUNTIME_SECONDS`` (set per run by the Run_Api) and ``ARTIFACT_BUCKET``,
``SIMULATIONS_TABLE``, ``SIMTJ_ENV`` and ``SIMTJ_PINNED_SUMO_VERSION`` (task definition and
image). Optional ``SIMTJ_OVERLAP_UPLOAD`` (``1``/``true`` default, ``0``/``false``,
case-insensitive; anything else is a configuration error, exit ``INPUT_MISSING``) switches the
overlapped trajectory upload. Installs the ``SIGTERM`` handler, calls ``execute_run`` and exits
with the Runner_Exit_Code.

Events go through ``simtj_realtime.RunEventPublisher`` over ``IotDataTransport`` (endpoint from
``IOT_DATA_ENDPOINT``). When the endpoint is unset the task falls back to ``UnavailableEventSink``:
nothing is published, each failure is logged and the run state is unaffected (4.7).
"""

from __future__ import annotations

import os
import re
import signal
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import Final

import boto3
from simtj_realtime import IotDataTransport, RunEventPublisher

from simtj_runner.adapters.aws import DynamoRunStatusStore, S3BlobStore, ecs_task_arn
from simtj_runner.adapters.local import UnavailableEventSink
from simtj_runner.adapters.realtime import RealtimeEventSink
from simtj_runner.clock import SystemClock
from simtj_runner.context import RunContext, overlap_upload_from_env
from simtj_runner.control import RunControl
from simtj_runner.engine import SumoEngine
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.logging import JsonLogger
from simtj_runner.pipeline import execute_run
from simtj_runner.ports import EventSink, RunnerPorts
from simtj_runner.tools import Tools

REQUIRED_ENV: Final[tuple[str, ...]] = (
    "RUN_ID",
    "CORRELATION_ID",
    "RUN_INPUT_MANIFEST_KEY",
    "OUTPUT_PREFIX",
    "MAX_RUNTIME_SECONDS",
    "ARTIFACT_BUCKET",
    "SIMULATIONS_TABLE",
    "SIMTJ_ENV",
    "SIMTJ_PINNED_SUMO_VERSION",
)
_PREFIX: Final[re.Pattern[str]] = re.compile(
    r"projects/(prj-[a-z0-9-]+)/runs/(run-[a-z0-9-]+)/outputs/"
)
DEFAULT_WORK_DIR: Final[str] = "/tmp/simtj-work"  # noqa: S108 - the task's ephemeral storage


def context_from_env(env: Mapping[str, str], started_monotonic: float) -> RunContext | None:
    """The ``RunContext`` of the environment, or ``None`` when it is incomplete or malformed."""
    if any(not env.get(name) for name in REQUIRED_ENV):
        return None
    match = _PREFIX.fullmatch(env["OUTPUT_PREFIX"])
    if match is None or match.group(2) != env["RUN_ID"] or not env["MAX_RUNTIME_SECONDS"].isdigit():
        return None
    overlap = overlap_upload_from_env(env)
    if overlap is None:
        return None
    return RunContext(
        run_id=env["RUN_ID"],
        correlation_id=env["CORRELATION_ID"],
        run_input_manifest_key=env["RUN_INPUT_MANIFEST_KEY"],
        output_prefix=env["OUTPUT_PREFIX"],
        max_runtime_seconds=int(env["MAX_RUNTIME_SECONDS"]),
        started_monotonic=started_monotonic,
        env_name=env["SIMTJ_ENV"],
        project_id=match.group(1),
        work_dir=Path(env.get("SIMTJ_WORK_DIR", DEFAULT_WORK_DIR)) / env["RUN_ID"],
        pinned_sumo_version=env["SIMTJ_PINNED_SUMO_VERSION"],
        overlap_upload=overlap,
    )


def build_event_sink(env: Mapping[str, str], env_name: str) -> EventSink:
    """The realtime sink when ``IOT_DATA_ENDPOINT`` is set, else the labelled unavailable sink."""
    endpoint = env.get("IOT_DATA_ENDPOINT", "").strip()
    if not endpoint:
        return UnavailableEventSink()
    return RealtimeEventSink(RunEventPublisher(IotDataTransport(endpoint)), env_name)


def main() -> int:
    log = JsonLogger()
    clock = SystemClock()
    ctx = context_from_env(os.environ, clock.monotonic())
    if ctx is None:
        return int(RunnerExit.INPUT_MISSING)
    try:
        tools = Tools.from_path(log)
    except RunnerFailure as failure:
        return int(failure.exit_code)
    control = RunControl(clock, ctx.started_monotonic, ctx.max_runtime_seconds)
    signal.signal(signal.SIGTERM, lambda _signum, _frame: control.terminate())
    events = build_event_sink(os.environ, ctx.env_name)
    status = DynamoRunStatusStore(
        client=boto3.client("dynamodb"),
        table=os.environ["SIMULATIONS_TABLE"],
        now_iso=clock.now_iso,
        events=events,
        log=log,
    )
    ports = RunnerPorts(
        blobs=S3BlobStore(boto3.client("s3"), os.environ["ARTIFACT_BUCKET"]),
        status=status,
        events=events,
        engine=SumoEngine(tools.sumo, ctx.pinned_sumo_version),
        clock=clock,
        ecs_task_arn=ecs_task_arn,
    )
    return int(execute_run(ctx, ports, tools=tools, log=log, control=control))


if __name__ == "__main__":
    sys.exit(main())
