"""The Sumo_Runner pipeline, steps 0 to 10 of the design (``execute_run``).

The same function runs in the Fargate task (``task.py``) and in Local_Runner_Mode (``cli.py``,
requirement 16.1); only the ports differ. A failure raises ``RunnerFailure``; ``execute_run``
turns it into a ``runner-failure.json`` (exits 2 to 5) and returns the Runner_Exit_Code. The
runner owns the transitions ``QUEUED -> PREPARING -> RUNNING`` and the
``resultManifestChecksum`` pointer; the Run_Finalizer owns everything after that.

DESIGN DEVIATION (departure re-basing, to be ratified): the design fixes SUMO to ``begin`` 0 and
``end`` = ``durationSeconds`` but is silent about the demand Time_Profile. The Zona Río demand
revision departs its vehicles at 25,200 s and later (07:00 window), so a literal run would see no
arrival (exit 4 ``NO_ARRIVALS``). The runner therefore subtracts the demand window's
``startSeconds`` from every ``depart`` in its run-local derived trips file. The demand revision is
never modified (3.10) and the transit flows already run on the run clock (``begin`` 0).
"""

from __future__ import annotations

import json
import shutil
import sys
import traceback
from collections.abc import Callable, Mapping
from contextlib import ExitStack
from dataclasses import dataclass
from typing import Any, Final

from simtj_contracts import PatchSet
from simtj_contracts._generated.constants import (
    DEFAULT_TRAJECTORY_SAMPLE_SECONDS,
    MAX_UNROUTABLE_TRIP_IDS,
)
from simtj_demand.routability import check_route_file

from simtj_runner import RUNNER_VERSION
from simtj_runner.checksums import sha256_checksum
from simtj_runner.context import RunContext
from simtj_runner.control import RunControl, RunTerminated
from simtj_runner.demand import (
    check_demand_files,
    compose_routability,
    drop_vehicles,
    enforce_unroutable_gate,
    requested_trips_of,
    routes_to_trips,
    shift_departures,
)
from simtj_runner.edge_metrics import edge_metrics_bytes, parse_edgedata
from simtj_runner.errors import RunnerFailure, sumo_failure, validation_failure
from simtj_runner.events import (
    EventError,
    ProgressThrottle,
    TelemetryThrottle,
    progress_event,
    publish_safely,
    telemetry_parts,
    warning_event,
)
from simtj_runner.exit_codes import CATEGORY_BY_EXIT, REPORTED_EXITS, RunnerExit
from simtj_runner.inputs import VerifiedInputs, read_run_inputs
from simtj_runner.logging import JsonLogger, tool_stderr_tail
from simtj_runner.manifest import (
    OutputKeys,
    StageTimingsData,
    VehicleCountsData,
    build_failure_report,
    build_result_manifest,
    manifest_bytes,
    unroutable_trips_bytes,
)
from simtj_runner.metrics import (
    compute_metrics,
    metrics_json,
    parse_summary_last_step,
    parse_teleport_count,
    parse_tripinfos,
)
from simtj_runner.outputs import deterministic_gzip, strip_generated_comment
from simtj_runner.patch.applier import PatchResult, apply_patch_set, summarize_net
from simtj_runner.patch.transit import parse_base_routes
from simtj_runner.ports import ObjectExists, RawVehicle, RunnerPorts
from simtj_runner.projection import SumoProjection, normalize_heading, parse_net_offset
from simtj_runner.sequence import StageCounter
from simtj_runner.signals import (
    SignalArtifact,
    SignalExportTooLarge,
    SignalOutputError,
    export_signals,
    signalized_links,
)
from simtj_runner.sumo_diagnostics import is_signal_load_error, log_tool_stderr
from simtj_runner.sumo_diagnostics import read_stderr as read_sumo_stderr
from simtj_runner.sumocfg import (
    EDGEDATA_ADD_FILE,
    EDGEDATA_OUTPUT_FILE,
    NET_FILE,
    ROUTES_FILE,
    TLS_ADD_FILE,
    TLS_STATES_ADD_FILE,
    TLS_STATES_OUTPUT_FILE,
    TRANSIT_ADD_FILE,
    TRANSIT_ROUTES_FILE,
    VTYPES_FILE,
    GeneratedFiles,
    build_sumocfg,
    edgedata_additional,
    tls_states_additional,
)
from simtj_runner.tools import Tools
from simtj_runner.trajectories import TrajectoryError, vehicle_type_for
from simtj_runner.trajectory_upload import (
    OverlappedTrajectoryUpload,
    TrajectoryUpload,
    upload_trajectories_sequential,
)
from simtj_runner.upload import OrderedUploader

CANDIDATE_ID_MAP_NAME: Final[str] = "candidate-id-map.json"
EDGE_METRICS_NAME: Final[str] = "edge-metrics.json"
UNROUTABLE_NAME: Final[str] = "unroutable-trips.json"
FAILURE_REPORT_NAME: Final[str] = "runner-failure.json"
SUMOCFG_NAME: Final[str] = "run.sumocfg"
JSON: Final[str] = "application/json"
XML: Final[str] = "application/xml"
GZIP: Final[str] = "application/gzip"


def _invalid_input() -> RunnerFailure:
    return RunnerFailure(RunnerExit.INPUT_MISSING, "RUN_INPUT_INVALID")


def demand_window_start(demand_manifest: bytes) -> int:
    """``timeWindow.startSeconds`` of the demand revision manifest (the Time_Profile start)."""
    try:
        document = json.loads(demand_manifest)
        start = document["timeWindow"]["startSeconds"]
    except (ValueError, KeyError, TypeError):
        raise _invalid_input() from None
    if isinstance(start, bool) or not isinstance(start, int) or start < 0:
        raise _invalid_input()
    return start


class _EngineHooks:
    """``EngineControl``: deadline and SIGTERM checks, progress and telemetry publishing."""

    def __init__(
        self,
        *,
        ctx: RunContext,
        ports: RunnerPorts,
        control: RunControl,
        log: JsonLogger,
        duration_seconds: int,
        telemetry: bool,
        projection: SumoProjection,
    ) -> None:
        self._ctx = ctx
        self._ports = ports
        self._control = control
        self._log = log
        self._duration = duration_seconds
        self._telemetry = telemetry
        self._projection = projection
        self._progress = ProgressThrottle(duration_seconds)
        self._telemetry_throttle = TelemetryThrottle()
        self._counter = StageCounter("RUNNING")

    def check(self) -> None:
        self._control.check()

    def _publish(self, build: Any, **kwargs: Any) -> None:
        sequence = self._counter.next()
        if sequence is None:
            return
        try:
            event = build(
                run_id=self._ctx.run_id,
                correlation_id=self._ctx.correlation_id,
                occurred_at=self._ports.clock.now_iso(),
                sequence=sequence,
                **kwargs,
            )
        except EventError:
            return
        publish_safely(
            self._ports.events,
            event,
            project_id=self._ctx.project_id,
            log=self._log,
            run_id=self._ctx.run_id,
            correlation_id=self._ctx.correlation_id,
        )

    def on_batch(self, sim_time: float, positions: Any) -> None:
        now = self._ports.clock.monotonic()
        percent = self._progress.maybe_emit(sim_time, now)
        if percent is not None:
            self._publish(progress_event, progress_percent=percent, sim_time_seconds=sim_time)
        if self._telemetry and self._telemetry_throttle.due(now):
            raw: list[RawVehicle] = positions()
            vehicles = [self._wgs84(v) for v in raw]
            # An empty sample must not use up the 2 s throttle window.
            sample = self._telemetry_throttle.maybe_sample(now, vehicles) if vehicles else None
            if sample:
                self._publish_telemetry(sim_time, sample)

    def _publish_telemetry(self, sim_time: float, sample: list[dict[str, Any]]) -> None:
        """Every vehicle, in consecutive parts; one INFO line per sample, WARNING at the ceiling."""
        try:
            built = telemetry_parts(
                run_id=self._ctx.run_id,
                correlation_id=self._ctx.correlation_id,
                occurred_at=self._ports.clock.now_iso(),
                sim_time_seconds=sim_time,
                vehicles=sample,
                next_sequence=self._counter.next,
            )
        except EventError:
            return
        if built is None:
            return
        common = {"runId": self._ctx.run_id, "correlationId": self._ctx.correlation_id}
        self._log.log(
            "INFO",
            "runner.telemetry.sample",
            **common,
            vehicleCount=built.vehicle_count,
            partCount=len(built.events),
            bytes=built.total_bytes,
        )
        if built.truncated:
            self._log.log(
                "WARNING",
                "runner.telemetry.truncated",
                **common,
                vehicleCount=built.vehicle_count,
                publishedVehicleCount=built.published_vehicles,
                partCount=len(built.events),
            )
        for event in built.events:
            publish_safely(
                self._ports.events,
                event,
                project_id=self._ctx.project_id,
                log=self._log,
                run_id=self._ctx.run_id,
                correlation_id=self._ctx.correlation_id,
            )

    def _wgs84(self, vehicle: RawVehicle) -> dict[str, Any]:
        vehicle_id, x, y, speed, angle, vtype_id = vehicle
        lon, lat = self._projection.to_wgs84(x, y)
        try:
            vehicle_type: str | None = vehicle_type_for(vtype_id)
        except ValueError:
            vehicle_type = None  # unknown vType: omit the optional field rather than guess
        wire: dict[str, Any] = {
            "vehicleId": vehicle_id,
            "position": [round(lon, 7), round(lat, 7)],
            "speedMps": min(100.0, max(0.0, round(speed, 2))),
            "headingDeg": normalize_heading(angle),
        }
        if vehicle_type is not None:
            wire["vehicleType"] = vehicle_type
        return wire

    def on_finished(self) -> None:
        percent = self._progress.finish()
        if percent is not None:
            self._publish(
                progress_event, progress_percent=percent, sim_time_seconds=float(self._duration)
            )


@dataclass
class _Timer:
    ports: RunnerPorts
    log: JsonLogger
    ctx: RunContext

    def step(self, name: str, started: float) -> float:
        now = self.ports.clock.monotonic()
        self.log.log(
            "INFO",
            "runner.step.finished",
            runId=self.ctx.run_id,
            correlationId=self.ctx.correlation_id,
            step=name,
            durationMs=max(0, round((now - started) * 1000)),
        )
        return now


def _log_phase(
    timer: _Timer,
    step: str,
    milliseconds: int,
    count: int | None = None,
    extra: dict[str, Any] | None = None,
) -> None:
    """One ``runner.step.finished`` line for a sub-phase; ``count`` is an index or total."""
    fields: dict[str, Any] = {"step": step, "durationMs": max(0, milliseconds), **(extra or {})}
    if count is not None:
        fields["count"] = count
    timer.log.log(
        "INFO",
        "runner.step.finished",
        runId=timer.ctx.run_id,
        correlationId=timer.ctx.correlation_id,
        **fields,
    )


def _log_trajectory_phases(timer: _Timer, upload: TrajectoryUpload) -> None:
    """Per-chunk and total parse/convert, JSON+gzip and PUT milliseconds, so a run shows whether
    it is CPU bound or S3 bound. In the overlapped path parse and encode ran in the worker process
    during the simulation; ``traj_drain`` is the wait left after SUMO exited."""
    for t in upload.timings:
        _log_phase(timer, "traj_parse", t.parse_ms, t.chunk_index)
        _log_phase(timer, "traj_encode", t.encode_ms, t.chunk_index)
        _log_phase(timer, "traj_put", t.put_ms, t.chunk_index)
    _log_phase(
        timer, "traj_parse_total", sum(t.parse_ms for t in upload.timings), len(upload.timings)
    )
    _log_phase(
        timer, "traj_encode_total", sum(t.encode_ms for t in upload.timings), len(upload.timings)
    )
    _log_phase(timer, "traj_put_total", sum(t.put_ms for t in upload.timings), len(upload.timings))
    _log_phase(timer, "traj_drain" if upload.overlapped else "traj_sequential", upload.drain_ms)


def _write_failure_report(
    ports: RunnerPorts, keys: OutputKeys, ctx: RunContext, failure: RunnerFailure
) -> None:
    """Best effort: the exit code still tells the finalizer the category (5.2)."""
    try:
        ports.blobs.put_new(
            keys.output(FAILURE_REPORT_NAME),
            build_failure_report(ctx.run_id, failure),
            JSON,
            correlation_id=ctx.correlation_id,
        )
    except ObjectExists:
        pass
    except Exception:  # noqa: BLE001, S110 - the report is advisory; the exit code is not
        pass


def execute_run(
    ctx: RunContext,
    ports: RunnerPorts,
    *,
    tools: Tools | None = None,
    log: JsonLogger | None = None,
    control: RunControl | None = None,
) -> RunnerExit:
    """Run steps 0 to 10 and return the Runner_Exit_Code."""
    log = log or JsonLogger()
    control = control or RunControl(ports.clock, ctx.started_monotonic, ctx.max_runtime_seconds)
    keys = OutputKeys(ctx.project_id, ctx.run_id)
    log.log("INFO", "runner.started", runId=ctx.run_id, correlationId=ctx.correlation_id)
    try:
        ctx.work_dir.mkdir(parents=True, exist_ok=True)
        with ExitStack() as cleanup:  # stops the trajectory worker on every way out
            return _execute(ctx, ports, tools or Tools.from_path(log), log, control, keys, cleanup)
    except RunTerminated:
        log.log("INFO", "runner.cancelled", runId=ctx.run_id, correlationId=ctx.correlation_id)
        return RunnerExit.TERMINATED
    except RunnerFailure as failure:
        log.log(
            "ERROR",
            "runner.failed",
            runId=ctx.run_id,
            correlationId=ctx.correlation_id,
            failureCategory=CATEGORY_BY_EXIT.get(failure.exit_code, "SUMO_ERROR"),
        )
        if failure.exit_code in REPORTED_EXITS:
            _write_failure_report(ports, keys, ctx, failure)
        return failure.exit_code
    except Exception:  # noqa: BLE001 - an unexpected crash is exit 1 (finalizer: SUMO_ERROR)
        # The traceback goes to the task's stderr only (paths reduced to base names); never to
        # a message, event or report.
        sys.stderr.write(tool_stderr_tail(traceback.format_exc()) + "\n")
        log.log(
            "ERROR",
            "runner.failed",
            runId=ctx.run_id,
            correlationId=ctx.correlation_id,
            failureCategory="SUMO_ERROR",
        )
        return RunnerExit.GENERIC
    finally:
        shutil.rmtree(ctx.work_dir, ignore_errors=True)


def _stop_if_rejected(outcome: str, ctx: RunContext, log: JsonLogger) -> bool:
    if outcome == "REJECTED":
        log.log(
            "INFO",
            "runner.cancelled",
            runId=ctx.run_id,
            correlationId=ctx.correlation_id,
            outcome="REJECTED",
        )
        return True
    return False


def _execute(  # noqa: C901, PLR0915 - the design's steps 0 to 10 read best in one place
    ctx: RunContext,
    ports: RunnerPorts,
    tools: Tools,
    log: JsonLogger,
    control: RunControl,
    keys: OutputKeys,
    cleanup: ExitStack,
) -> RunnerExit:
    clock = ports.clock
    timer = _Timer(ports, log, ctx)
    work = ctx.work_dir

    # Step 0: tool versions equal the pin (2.8).
    mark = clock.monotonic()
    versions = tools.versions()
    if any(version != ctx.pinned_sumo_version for version in versions.values()):
        raise sumo_failure("SUMO_VERSION_MISMATCH")
    mark = timer.step("versions", mark)
    control.check()

    # Step 1: the manifest and every artifact, verified before anything else (2.3).
    inputs: VerifiedInputs = read_run_inputs(ports.blobs, ctx)
    manifest = inputs.manifest
    mark = timer.step("inputs", mark)
    control.check()

    # Step 2: QUEUED -> PREPARING with the task ARN (9.6).
    arn = ports.ecs_task_arn()
    outcome = ports.status.transition(
        ctx.run_id,
        "QUEUED",
        "PREPARING",
        ctx.correlation_id,
        {"ecsTaskArn": arn} if arn else None,
    )
    if _stop_if_rejected(outcome, ctx, log):
        return RunnerExit.GENERIC
    control.check()

    # Step 3: the demand files cannot put a bus in the demand (3.18).
    check_demand_files(inputs.artifacts["vtypes"], inputs.artifacts["routes"])
    control.check()

    # Step 4: base routes, then the Patch_Applier (3.1 to 3.7, 3.23).
    patch_started = clock.monotonic()
    try:
        patch_set = PatchSet.model_validate_json(inputs.artifacts["patchSet"])
        roads = json.loads(inputs.artifacts["roads"])
        network_manifest = json.loads(inputs.artifacts["networkManifest"])
        projection_string = network_manifest["projection"]
    except (ValueError, KeyError, TypeError):
        raise _invalid_input() from None
    if not isinstance(projection_string, str):
        raise _invalid_input()
    base_routes = parse_base_routes(roads)

    def netconvert(args: Any) -> None:
        tools.run(
            tools.netconvert,
            [*args],
            cwd=work,
            failure_key="NETCONVERT_FAILED",
            run_id=ctx.run_id,
            correlation_id=ctx.correlation_id,
        )

    patch: PatchResult = apply_patch_set(
        run_id=ctx.run_id,
        scenario_version_id=manifest.scenario_version_id,
        network_revision_id=manifest.network_revision_id,
        operations=patch_set.operations,
        base_net_bytes=inputs.artifacts["network"],
        projection=projection_string,
        roads=roads,
        base_routes=base_routes,
        duration_seconds=manifest.duration_seconds,
        workdir=work,
        netconvert=netconvert,
    )
    patch_apply_seconds = clock.monotonic() - patch_started
    mark = timer.step("patch", mark)
    control.check()

    # Step 5: reroute on the candidate network and gate the unroutable fraction (3.10 to 3.13).
    reroute_started = clock.monotonic()
    base_net_path = work / "base.net.xml"
    requested_report = check_route_file(inputs.artifacts["routes"], base_net_path)
    requested_ids = requested_trips_of(inputs.artifacts["routes"])
    window_start = demand_window_start(inputs.artifacts["demandManifest"])
    trips = routes_to_trips(shift_departures(inputs.artifacts["routes"], window_start))
    (work / "demand-trips.xml").write_bytes(trips)
    (work / VTYPES_FILE).write_bytes(inputs.artifacts["vtypes"])
    tools.run(
        tools.duarouter,
        [
            "--net-file", str(patch.candidate_net),
            "--route-files", "demand-trips.xml",
            "--additional-files", VTYPES_FILE,
            "--output-file", "candidate-routes.full.rou.xml",
            "--vtype-output", "discard-vtypes.xml",
            "--alternatives-output", "discard.alt.xml",
            "--seed", str(manifest.seed),
            "--ignore-errors", "true",
            "--routing-algorithm", "dijkstra",
            "--routing-threads", "0",
            "--weights.random-factor", "1",
            "--precision", "2",
            "--write-license", "false",
            "--write-metadata", "false",
            "--no-step-log", "true",
            "--xml-validation", "never",
            "--error-log", "duarouter.log",
        ],
        cwd=work,
        failure_key="SUMO_FAILED",
        run_id=ctx.run_id,
        correlation_id=ctx.correlation_id,
    )  # fmt: skip
    full_routes = (work / "candidate-routes.full.rou.xml").read_bytes()
    candidate_report = check_route_file(full_routes, patch.candidate_net)
    routability = compose_routability(
        requested_report,
        candidate_report,
        requested_ids=requested_ids,
        candidate_ids=set(requested_trips_of(full_routes)),
    )
    gate = enforce_unroutable_gate(routability, manifest.max_unroutable_fraction)
    candidate_routes = drop_vehicles(full_routes, candidate_report.unroutable_trip_ids)
    (work / ROUTES_FILE).write_bytes(candidate_routes)
    unroutable_bytes: bytes | None = None
    if routability.unroutable_trips > 0:
        if routability.unroutable_trips > MAX_UNROUTABLE_TRIP_IDS:
            raise sumo_failure("OUTPUT_INCONSISTENT")
        unroutable_bytes = unroutable_trips_bytes(ctx.run_id, routability.unroutable_trip_ids)
    if gate.warn:
        _publish_unroutable_warning(ctx, ports, log, routability.unroutable_trips)
    reroute_seconds = clock.monotonic() - reroute_started
    mark = timer.step("reroute", mark)
    control.check()

    # Step 6: the SUMO configuration (10.1 to 10.4).
    edgedata_definition = edgedata_additional()
    (work / EDGEDATA_ADD_FILE).write_bytes(edgedata_definition)
    # Signal states (3d-sumo-scene 6.1, 6.8): the file exists only for a network with traffic
    # lights, read from the candidate network (a patch set can rebuild it).
    try:
        signalized = signalized_links(patch.candidate_net)
    except SignalOutputError:
        raise sumo_failure("SIGNAL_OUTPUT_INVALID") from None
    tls_states_definition = tls_states_additional() if signalized else None
    if tls_states_definition is not None:
        (work / TLS_STATES_ADD_FILE).write_bytes(tls_states_definition)
    checksums = {
        EDGEDATA_ADD_FILE: sha256_checksum(edgedata_definition),
        NET_FILE: sha256_checksum(patch.candidate_net.read_bytes()),
        VTYPES_FILE: sha256_checksum(inputs.artifacts["vtypes"]),
        ROUTES_FILE: sha256_checksum(candidate_routes),
    }
    for name, path in (
        (TRANSIT_ADD_FILE, patch.transit_additional),
        (TLS_ADD_FILE, patch.tls_additional),
        (TRANSIT_ROUTES_FILE, patch.transit_routes),
    ):
        if path is not None:
            checksums[name] = sha256_checksum(path.read_bytes())
    if tls_states_definition is not None:
        checksums[TLS_STATES_ADD_FILE] = sha256_checksum(tls_states_definition)
    config = build_sumocfg(
        seed=manifest.seed,
        duration_seconds=manifest.duration_seconds,
        sample_seconds=DEFAULT_TRAJECTORY_SAMPLE_SECONDS,
        files=GeneratedFiles(checksums),
        runner_version=RUNNER_VERSION,
    )
    sumocfg_path = work / SUMOCFG_NAME
    sumocfg_path.write_bytes(config)
    sumo_config_checksum = sha256_checksum(config)
    control.check()

    # Step 7: PREPARING -> RUNNING, then SUMO under the engine port (4.2, 4.8, 6.10).
    outcome = ports.status.transition(ctx.run_id, "PREPARING", "RUNNING", ctx.correlation_id, None)
    if _stop_if_rejected(outcome, ctx, log):
        return RunnerExit.GENERIC
    candidate_offset = parse_net_offset(summarize_net(patch.candidate_net).net_offset)
    projection = SumoProjection(projection_string, candidate_offset)
    hooks = _EngineHooks(
        ctx=ctx,
        ports=ports,
        control=control,
        log=log,
        duration_seconds=manifest.duration_seconds,
        telemetry=manifest.telemetry,
        projection=projection,
    )
    uploader = OrderedUploader(ports.blobs, keys, ctx.correlation_id, lambda: control.terminated)
    overlap: OverlappedTrajectoryUpload | None = None
    if ctx.overlap_upload:
        overlap = OverlappedTrajectoryUpload(
            fcd_path=work / "fcd.xml",
            projection_string=projection_string,
            net_offset=candidate_offset,
            uploader=uploader,
            run_id=ctx.run_id,
            project_id=ctx.project_id,
            sample_seconds=DEFAULT_TRAJECTORY_SAMPLE_SECONDS,
            duration_seconds=manifest.duration_seconds,
        )
        cleanup.callback(overlap.abort)
        overlap.start()  # a start failure is absorbed: the upload then runs sequentially
    simulation_started = clock.monotonic()
    try:
        ports.engine.run(
            sumocfg_path,
            seed=manifest.seed,
            duration_seconds=manifest.duration_seconds,
            control=hooks,
        )
    except RunnerFailure as failure:
        if failure.exit_code is not RunnerExit.SUMO_ERROR:
            raise
        sumo_stderr = read_sumo_stderr(work)
        log_tool_stderr(sumo_stderr, log, run_id=ctx.run_id, correlation_id=ctx.correlation_id)
        signal_ops = [op for op in patch_set.operations if op.type == "SET_SIGNAL_PHASE"]
        if patch.tls_additional is not None and signal_ops and is_signal_load_error(sumo_stderr):
            # The simulation refused the traffic signal programs this patch set produced (SL-17).
            raise validation_failure(
                "SIGNAL_PROGRAM_REJECTED",
                opId=signal_ops[0].op_id,
                ids=sorted({op.junction_id for op in signal_ops}),
            ) from None
        raise
    simulation_seconds = clock.monotonic() - simulation_started
    mark = timer.step("simulation", mark)
    control.check()
    if overlap is not None:
        overlap.signal_done()  # the worker drains the tail of fcd.xml while the metrics run

    # Step 8: metrics from the outputs; no arrival fails the run (11.8).
    tripinfo = strip_generated_comment((work / "tripinfo.xml").read_bytes())
    summary = strip_generated_comment((work / "summary.xml").read_bytes())
    stats = strip_generated_comment((work / "stats.xml").read_bytes())
    last_step = parse_summary_last_step(summary)
    values = compute_metrics(parse_tripinfos(tripinfo), last_step, manifest.duration_seconds)
    teleports = parse_teleport_count(stats)
    edge_metrics = edge_metrics_bytes(
        manifest.network_revision_id,
        parse_edgedata(strip_generated_comment((work / EDGEDATA_OUTPUT_FILE).read_bytes())),
    )
    signal_artifacts = _export_signals(ctx, ports, log, signalized, manifest)
    counts = VehicleCountsData(
        last_step.inserted,
        last_step.arrived,
        last_step.running,
        last_step.waiting,
        values.arrived_transit_buses,
    )
    mark = timer.step("metrics", mark)

    # Step 9: ordered upload, manifest last, then the checksum pointer (5.11, SL-9).
    upload_started = clock.monotonic()
    trajectories = overlap.finish(control) if overlap is not None else None
    if trajectories is None:
        if overlap is not None:
            # The overlapped result is not trusted: say why (the fixed reason code upper-cased as
            # ``outcome``, the worker's exit code as ``count``; the log field set is closed, 15.5),
            # then redo it in order. Chunks already put are skipped in memory when equal.
            exit_code = overlap.worker_exit_code
            _log_phase(
                timer,
                "traj_fallback",
                0,
                count=exit_code if exit_code is not None and exit_code >= 0 else None,
                extra={"outcome": (overlap.fallback_reason or "tail_incomplete").upper()},
            )
        try:
            trajectories = upload_trajectories_sequential(
                fcd_path=work / "fcd.xml",
                projection=projection,
                uploader=uploader,
                control=control,
                run_id=ctx.run_id,
                project_id=ctx.project_id,
                sample_seconds=DEFAULT_TRAJECTORY_SAMPLE_SECONDS,
                duration_seconds=manifest.duration_seconds,
            )
        except TrajectoryError:
            raise sumo_failure("OUTPUT_INCONSISTENT") from None
        trajectories.drain_ms = round((clock.monotonic() - upload_started) * 1000)
    chunk_windows = trajectories.windows
    chunk_count = len(chunk_windows)
    if chunk_count == 0:
        raise sumo_failure("OUTPUT_INCONSISTENT")
    _log_trajectory_phases(timer, trajectories)
    for artifact in signal_artifacts:
        uploader.put(artifact.key, artifact.body, GZIP)
    edge_metrics_key = keys.output(EDGE_METRICS_NAME)
    small_started = clock.monotonic()
    control.check()
    small: list[tuple[str, Callable[[], bytes], str]] = [
        ("metrics.json", lambda: metrics_json(ctx.run_id, values), JSON),
        (EDGE_METRICS_NAME, lambda: edge_metrics, JSON),
        (CANDIDATE_ID_MAP_NAME, lambda: patch.id_map_bytes, JSON),
        (SUMOCFG_NAME, lambda: config, XML),
    ]
    if unroutable_bytes is not None:
        small.append((UNROUTABLE_NAME, lambda: unroutable_bytes, JSON))
    if patch.rebuilt:
        small.append(
            (
                "candidate.net.xml.gz",
                lambda: deterministic_gzip(patch.candidate_net.read_bytes()),
                GZIP,
            )
        )
    for name, path in (
        (TLS_ADD_FILE, patch.tls_additional),
        (TRANSIT_ADD_FILE, patch.transit_additional),
        (TRANSIT_ROUTES_FILE, patch.transit_routes),
    ):
        if path is not None:
            small.append((name, path.read_bytes, XML))
    small += [
        ("candidate-routes.rou.xml.gz", lambda: deterministic_gzip(candidate_routes), GZIP),
        ("tripinfo.xml.gz", lambda: deterministic_gzip(tripinfo), GZIP),
        ("summary.xml.gz", lambda: deterministic_gzip(summary), GZIP),
        ("stats.xml", lambda: stats, XML),
    ]
    small_timings = uploader.put_concurrent(small)
    _log_phase(timer, "upload_small", round((clock.monotonic() - small_started) * 1000), len(small))
    _log_phase(timer, "upload_small_sum", round(sum(small_timings.values()) * 1000), len(small))
    upload_seconds = clock.monotonic() - upload_started

    result_manifest = build_result_manifest(
        inputs=manifest,
        sumo_version=ports.engine.sumo_version,
        sumo_config_checksum=sumo_config_checksum,
        keys=keys,
        chunk_count=chunk_count,
        trajectory_chunks=chunk_windows,
        edge_metrics_key=edge_metrics_key,
        signal_chunks=[(a.key, a.start_seconds, a.end_seconds) for a in signal_artifacts],
        input_summary=(patch.transit_route_count, len(signalized)),
        candidate_id_map_key=keys.output(CANDIDATE_ID_MAP_NAME),
        unroutable_trips_key=keys.output(UNROUTABLE_NAME) if unroutable_bytes else None,
        artifact_checksums=uploader.checksums,
        routability=routability,
        counts=counts,
        teleports=teleports,
        timings=StageTimingsData(
            round(patch_apply_seconds, 3),
            round(reroute_seconds, 3),
            round(simulation_seconds, 3),
            round(upload_seconds, 3),
        ),
    )
    manifest_checksum = uploader.put_manifest(result_manifest)
    assert manifest_checksum == sha256_checksum(manifest_bytes(result_manifest))
    timer.step("upload", mark)
    log.log(
        "INFO",
        "runner.upload.finished",
        runId=ctx.run_id,
        correlationId=ctx.correlation_id,
        count=len(uploader.checksums) + 1,
    )
    if not ports.status.record_result_manifest_checksum(ctx.run_id, manifest_checksum):
        _stop_if_rejected("REJECTED", ctx, log)
        return RunnerExit.GENERIC

    # Step 10.
    log.log("INFO", "runner.completed", runId=ctx.run_id, correlationId=ctx.correlation_id)
    return RunnerExit.OK


def _export_signals(
    ctx: RunContext,
    ports: RunnerPorts,
    log: JsonLogger,
    signalized: Mapping[str, int],
    manifest: Any,
) -> list[SignalArtifact]:
    """Requirement 6.3 to 6.9: the signal chunks of a finished SUMO run, or ``[]`` when the
    network has no signalized junction. An exit code of zero from SUMO is not enough: a missing,
    empty or inconsistent output fails the run."""
    if not signalized:
        return []
    started = ports.clock.monotonic()
    try:
        artifacts = export_signals(
            ctx.work_dir / TLS_STATES_OUTPUT_FILE,
            signals=signalized,
            run_id=ctx.run_id,
            network_revision_id=manifest.network_revision_id,
            project_id=ctx.project_id,
            duration_seconds=manifest.duration_seconds,
        )
    except SignalOutputError:
        raise sumo_failure("SIGNAL_OUTPUT_INVALID") from None
    except SignalExportTooLarge:
        raise sumo_failure("SIGNAL_EXPORT_TOO_LARGE") from None
    # The log field set is closed and shared with the TypeScript logger, so each figure of
    # requirement 6.12 is one ``count`` under its own ``step`` name.
    figures = {
        "signal_signals": len(signalized),
        "signal_chunks": len(artifacts),
        "signal_changes": sum(a.change_count for a in artifacts),
        "signal_bytes": sum(len(a.body) for a in artifacts),
    }
    for step, count in figures.items():
        log.log(
            "INFO",
            "runner.step.finished",
            runId=ctx.run_id,
            correlationId=ctx.correlation_id,
            step=step,
            count=count,
        )
    log.log(
        "INFO",
        "runner.step.finished",
        runId=ctx.run_id,
        correlationId=ctx.correlation_id,
        step="signal_export",
        durationMs=max(0, round((ports.clock.monotonic() - started) * 1000)),
    )
    return artifacts


def _publish_unroutable_warning(
    ctx: RunContext, ports: RunnerPorts, log: JsonLogger, count: int
) -> None:
    sequence = StageCounter("PREPARING").next()
    if sequence is None:
        return
    try:
        event = warning_event(
            run_id=ctx.run_id,
            correlation_id=ctx.correlation_id,
            occurred_at=ports.clock.now_iso(),
            sequence=sequence,
            code="UNROUTABLE_TRIPS",
            count=count,
        )
    except EventError:
        return
    publish_safely(
        ports.events,
        event,
        project_id=ctx.project_id,
        log=log,
        run_id=ctx.run_id,
        correlation_id=ctx.correlation_id,
    )


__all__ = ["RunContext", "demand_window_start", "execute_run"]
