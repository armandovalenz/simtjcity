"""Orchestrator and persistence (design "Orchestrator and persistence", SD-4, SD-5, SD-6, X-11).

``run_build`` drives one Demand_Build from ``PENDING`` to a terminal status; ``persist`` publishes
one demand revision. Every side effect goes through the ports in ``ports.py``, so the unit tests
run it against in-memory fakes. All demand built here is synthetic (R-synthetic): the label is set
by ``manifest.py`` and ``aws_store.py`` and cannot be chosen by any input.

Write order: S3 objects first, then one ``TransactWriteItems`` with the DynamoDB pointer. A failure
after the ``demandRevisionId`` exists deletes the uploaded keys in reverse order and leaves the ID
either published by another build, or marked ``FAILED`` (never silently unmarked), except when the
project is being deleted (X-11): then nothing is written for the ID at all.
"""

from __future__ import annotations

import gzip
import json
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final, Literal

import sumolib
from simtj_contracts import (
    VTYPE_DEFAULTS,
    DefaultDemandInputs,
    DemandRequest,
    NetworkRevisionManifest,
    ZoneSet,
    ZoneSetManifest,
    network_manifest_key,
    network_net_xml_key,
    parse_contract,
    zone_set_geojson_key,
    zone_set_manifest_key,
    zone_set_taz_key,
)
from simtj_contracts._generated.constants import ERROR_CODES
from simtj_contracts.validation import load_json

from simtj_demand import __version__
from simtj_demand.allocation import cell_trip_total
from simtj_demand.aws_store import (
    area_sk,
    demand_build_sk,
    demand_pointer_item,
    demand_pointer_sk,
    fingerprint_claim_item,
    fingerprint_claim_sk,
    project_pk,
    zone_set_sk,
)
from simtj_demand.default_assumptions import DefaultAssumptions, assumptions_for
from simtj_demand.default_request import build_default_request
from simtj_demand.default_status import record_default_failed, record_default_ready
from simtj_demand.errors import BuilderError, to_build_failure, top_level_code
from simtj_demand.fingerprint import fingerprint_inputs, input_fingerprint
from simtj_demand.manifest import DemandKeys, build_manifest, manifest_bytes, sha256_checksum
from simtj_demand.outcome import decide_outcome
from simtj_demand.pipeline import BuildOutputs, build_artifacts
from simtj_demand.ports import Blobs, Clock, IdSource, Logger, PublishResult, StatusUpdate, Store
from simtj_demand.request import apply_default_time_profile, load_request
from simtj_demand.semantics import DemandLimits, validate_semantics
from simtj_demand.sumo_tools import ToolRunner
from simtj_demand.transit_overlay import (
    TransitOverlay,
    TransitOverlayError,
    check_overlay_matches,
)
from simtj_demand.zones import ZoneIndex, effective_zones

# The 30 s reserve lets the builder record a timeout before the state machine's task timeout (5.4).
TIMEOUT_RESERVE_SECONDS: Final = 30.0
ACTIVE_STATUSES: Final = ("PENDING", "BUILDING")
_JSON: Final = "application/json"
_XML: Final = "application/xml"


@dataclass(frozen=True)
class JobInput:
    """The state machine overrides (design "Fargate entrypoint")."""

    project_id: str
    demand_build_id: str  # JOB_ID
    input_key: str  # INPUT_KEY
    correlation_id: str | None = None  # CORRELATION_ID; generated once when missing (10.3)
    # ``DEFAULT`` makes ``input_key`` a DefaultDemandInputs object (16.1). ``None`` reads the
    # ``origin`` of the Demand_Build item, which is how the Fargate task finds it.
    origin: str | None = None


@dataclass(frozen=True)
class Deps:
    """Everything the orchestrator touches outside the pure core."""

    store: Store
    blobs: Blobs
    runner: ToolRunner
    clock: Clock
    ids: IdSource
    logger: Logger
    limits: DemandLimits
    workdir: Path  # fresh and private to this build; the caller removes it
    sumo_version: Callable[[], str]
    bicycle_enabled: bool = False
    # Local mode: the network is stored as ``network.net.xml.gz``; the manifest checksum covers the
    # uncompressed bytes (design step 8).
    network_gzip: bool = False
    # Optional transit lines (D-14). Verified against the request's network revision; never part
    # of the fingerprint, the manifest or the published keys. ``None`` leaves the build unchanged.
    transit: TransitOverlay | None = None


@dataclass(frozen=True)
class PersistContext:
    project_id: str
    demand_build_id: str
    request: DemandRequest  # with the applied Time_Profile
    fingerprint: str
    correlation_id: str
    sumo_version: str
    origin: str = "USER"
    assumptions_version: str | None = None
    default_profile: dict[str, Any] | None = None


@dataclass(frozen=True)
class BuildResult:
    """Terminal state of one ``run_build``.

    ``status`` is ``READY``, ``FAILED`` or ``SKIPPED`` (another writer already moved the build out
    of ``PENDING``; nothing was done). ``demand_revision_id`` is set for ``READY`` and for a
    ``FAILED`` build whose persistence started (10.6); it is ``None`` for every earlier failure.
    """

    status: Literal["READY", "FAILED", "SKIPPED"]
    correlation_id: str
    demand_revision_id: str | None = None
    reused: bool = False
    error: BuilderError | None = None


class PersistError(BuilderError):
    """Persistence failed and has already written its pointer and Demand_Build status."""

    def __init__(self, cause: BuilderError, demand_revision_id: str) -> None:
        super().__init__(cause.code, cause.issues, cause.details)
        self.demand_revision_id = demand_revision_id


# --- helpers ------------------------------------------------------------------------------


def _read(deps: Deps, key: str, missing_code: str) -> bytes:
    try:
        return deps.blobs.get(key)
    except KeyError:
        raise BuilderError(missing_code) from None


def _checksum_matches(data: bytes, expected: str) -> bool:
    return sha256_checksum(data) == expected


def _total_trips(req: DemandRequest) -> int:
    window = req.time_profile.time_window  # type: ignore[union-attr]
    return sum(cell_trip_total(c.vehicles_per_hour, window) for c in req.od_matrix)


def _fail_build(deps: Deps, job: JobInput, err: BuilderError) -> None:
    """Guarded ``DBUILD -> FAILED`` (GP-7): ``SET`` only; a no-op when the build is terminal."""
    deps.store.update_status(
        project_pk(job.project_id),
        demand_build_sk(job.demand_build_id),
        "FAILED",
        ACTIVE_STATUSES,
        {"failure": to_build_failure(err)},
    )


def _ready_build(
    deps: Deps, project_id: str, demand_build_id: str, demand_revision_id: str
) -> None:
    deps.store.update_status(
        project_pk(project_id),
        demand_build_sk(demand_build_id),
        "READY",
        ACTIVE_STATUSES,
        {"demandRevisionId": demand_revision_id},
    )


def _semantic_error(req: DemandRequest, issues: list[Any]) -> BuilderError:
    first = issues[0].code
    if first == "DEMAND_TRIP_CAP_EXCEEDED":
        return BuilderError(first, details={"totalTrips": _total_trips(req)})
    return BuilderError(top_level_code(issues, layer_code=first), issues)


# --- run_build ----------------------------------------------------------------------------


def run_build(job: JobInput, deps: Deps) -> BuildResult:
    """Steps 1 to 12 of design "Orchestrator and persistence"."""
    t0 = deps.clock.monotonic()
    correlation_id = job.correlation_id or deps.ids.new_correlation_id()
    base: dict[str, Any] = {"correlationId": correlation_id, "projectId": job.project_id}
    deps.logger.log("INFO", "demand.build.started", **base)

    def duration_ms() -> int:
        return round((deps.clock.monotonic() - t0) * 1000)

    try:
        result = _run(job, deps, correlation_id, t0, base, duration_ms)
    except PersistError as err:
        deps.logger.log(
            "ERROR",
            "demand.build.failed",
            **base,
            demandRevisionId=err.demand_revision_id,
            errorCode=err.code,
            durationMs=duration_ms(),
        )
        result = BuildResult(
            "FAILED", correlation_id, demand_revision_id=err.demand_revision_id, error=err
        )
    except BuilderError as err:
        result = _failed(deps, job, correlation_id, base, err, duration_ms())
    except Exception as exc:  # noqa: BLE001 - every unexpected failure is INTERNAL_ERROR
        result = _failed(
            deps, job, correlation_id, base, BuilderError("INTERNAL_ERROR"), duration_ms(), exc
        )
    _record_default_outcome(job, deps, result, base)
    return result


def _build_origin(deps: Deps, job: JobInput) -> str:
    """``DEFAULT`` or ``USER``: the job override, else the Demand_Build item (absent: ``USER``)."""
    if job.origin is not None:
        return job.origin
    item = deps.store.get_item(project_pk(job.project_id), demand_build_sk(job.demand_build_id))
    return "DEFAULT" if item is not None and item.get("origin") == "DEFAULT" else "USER"


def _record_default_outcome(
    job: JobInput, deps: Deps, result: BuildResult, base: dict[str, Any]
) -> None:
    """Move ``StudyArea.defaultDemand`` to the outcome of a ``DEFAULT`` build (R30.10, R30.11).

    Never raises and never changes ``result``: the Demand_Build item stays the source of truth, and
    a status that cannot be written is logged once. A ``SKIPPED`` build did nothing.
    """
    if result.status == "SKIPPED":
        return
    try:
        if _build_origin(deps, job) != "DEFAULT":
            return
        build = deps.store.get_item(
            project_pk(job.project_id), demand_build_sk(job.demand_build_id)
        )
        if build is None:
            return
        zone_set_id = str(build["zoneSetRevisionId"])
        pointer = deps.store.get_item(project_pk(job.project_id), zone_set_sk(zone_set_id))
        if pointer is None:
            return
        ids = {
            "project_id": job.project_id,
            "area_id": str(pointer["areaId"]),
            "network_revision_id": str(build["networkRevisionId"]),
        }
        if result.status == "READY" and result.demand_revision_id is not None:
            recorded = record_default_ready(
                deps.store,
                **ids,
                zone_set_revision_id=zone_set_id,
                demand_revision_id=result.demand_revision_id,
            )
        else:
            code = result.error.code if result.error is not None else "INTERNAL_ERROR"
            recorded = record_default_failed(deps.store, **ids, code=code)
        if not recorded:
            deps.logger.log("WARNING", "demand.default.status_not_recorded", **base)
    except Exception:  # noqa: BLE001 - the status is best effort; the build outcome stands
        deps.logger.log("WARNING", "demand.default.status_not_recorded", **base)


def _failed(
    deps: Deps,
    job: JobInput,
    correlation_id: str,
    base: dict[str, Any],
    err: BuilderError,
    duration_ms: int,
    cause: BaseException | None = None,
) -> BuildResult:
    # No demandRevisionId exists yet, so neither the Demand_Build nor the result carries one and
    # no Demand_Pointer is written (SD-4, 5.4, 10.6). ``cause`` is never logged (no raw content).
    del cause
    _fail_build(deps, job, err)
    deps.logger.log(
        "ERROR", "demand.build.failed", **base, errorCode=err.code, durationMs=duration_ms
    )
    return BuildResult("FAILED", correlation_id, error=err)


def _run(
    job: JobInput,
    deps: Deps,
    correlation_id: str,
    t0: float,
    base: dict[str, Any],
    duration_ms: Callable[[], int],
) -> BuildResult:
    store, project_id = deps.store, job.project_id
    build_pk, build_sk = project_pk(project_id), demand_build_sk(job.demand_build_id)

    # 1. The inputs, then PENDING -> BUILDING. False: another writer already finished the build.
    raw = deps.blobs.get(job.input_key)
    if not store.update_status(build_pk, build_sk, "BUILDING", ("PENDING",), {}):
        return BuildResult("SKIPPED", correlation_id)

    # 2. Schema layer, before any zone set or network read (1.1). A default build reads a
    # DefaultDemandInputs object instead and derives its Demand_Request below (16.1).
    origin = _build_origin(deps, job)
    default_inputs: DefaultDemandInputs | None = None
    assumptions: DefaultAssumptions | None = None
    req: DemandRequest | None = None
    if origin == "DEFAULT":
        default_inputs = load_default_inputs(raw)
        # The table row is the one the inputs name; an unpublished version is INTERNAL_ERROR.
        assumptions = assumptions_for(default_inputs.assumptions_version)
        network_revision_id = default_inputs.network_revision_id
        zone_set_revision_id = default_inputs.zone_set_revision_id
    else:
        req = load_request(raw)
        if req.project_id != project_id:
            raise BuilderError("INTERNAL_ERROR")
        req = apply_default_time_profile(req)
        network_revision_id = req.network_revision_id
        zone_set_revision_id = req.zone_set_revision_id

    # 3. Zone set pointer. One answer for absent, not READY and foreign (1.6).
    pointer = store.get_item(build_pk, zone_set_sk(zone_set_revision_id))
    if (
        pointer is None
        or pointer.get("status") != "READY"
        or pointer.get("projectId") != project_id
    ):
        raise BuilderError("ZONE_SET_NOT_READY")
    if pointer.get("networkRevisionId") != network_revision_id:
        raise BuilderError("ZONE_SET_NETWORK_MISMATCH")

    # 4. The study area must be READY on the requested network revision (1.3).
    area_id = str(pointer["areaId"])
    area = store.get_item(build_pk, area_sk(area_id))
    if (
        area is None
        or area.get("status") != "READY"
        or area.get("networkRevisionId") != network_revision_id
    ):
        raise BuilderError("NETWORK_NOT_READY")

    # 4b. A default build needs the network now: its volumes come from lanes and road classes.
    net_path: Path | None = None
    default_profile: dict[str, Any] | None = None
    if default_inputs is not None and assumptions is not None:
        net_path = _fetch_network(deps, project_id, network_revision_id, area_id)
        built = build_default_request(
            _read_net(net_path), default_inputs, assumptions, project_id=project_id
        )
        req = apply_default_time_profile(built.request)
        default_profile = built.profile
    assert req is not None
    ctx_fields = {
        **base,
        "networkRevisionId": req.network_revision_id,
        "zoneSetRevisionId": req.zone_set_revision_id,
        "seed": req.seed,
    }

    # 5. Zone set artifacts, each verified against its recorded SHA-256 (1.8).
    zone_ids = {
        "project_id": project_id,
        "area_id": area_id,
        "zone_set_revision_id": req.zone_set_revision_id,
    }
    manifest_raw = _read(deps, zone_set_manifest_key(**zone_ids), "ZONE_SET_NOT_READY")
    if not _checksum_matches(manifest_raw, str(pointer.get("manifestChecksum"))):
        raise BuilderError("ZONE_SET_CHECKSUM_MISMATCH")
    zone_manifest = _parse(
        ZoneSetManifest, "ZoneSetManifest", manifest_raw, "ZONE_SET_CHECKSUM_MISMATCH"
    )
    recorded = {a.role: a.checksum for a in zone_manifest.artifacts}
    geojson_raw = _read(deps, zone_set_geojson_key(**zone_ids), "ZONE_SET_NOT_READY")
    taz_raw = _read(deps, zone_set_taz_key(**zone_ids), "ZONE_SET_NOT_READY")
    for role, data in (("zonesGeojson", geojson_raw), ("zonesTaz", taz_raw)):
        if role not in recorded or not _checksum_matches(data, recorded[role]):
            raise BuilderError("ZONE_SET_CHECKSUM_MISMATCH")
    zone_set = _parse(ZoneSet, "ZoneSet", geojson_raw, "ZONE_SET_CHECKSUM_MISMATCH")
    index = ZoneIndex.from_artifacts(zone_set, taz_raw)

    # 6. Limits, default Time_Profile (applied above) and semantics.
    issues = validate_semantics(req, index, deps.limits, bicycle_enabled=deps.bicycle_enabled)
    if issues:
        raise _semantic_error(req, issues)

    # 7. Fingerprint and reuse through DEMANDFP# (6.4).
    sumo = deps.sumo_version()
    fingerprint = input_fingerprint(
        fingerprint_inputs(
            req,
            generator_version=__version__,
            sumo_version=sumo,
            vtype_defaults_version=VTYPE_DEFAULTS["version"],
            origin=origin,
            assumptions_version=assumptions.assumptions_version if assumptions else None,
        )
    )
    claim = store.get_item(build_pk, fingerprint_claim_sk(fingerprint))
    if claim is not None:
        existing_id = str(claim["demandRevisionId"])
        existing = store.get_item(build_pk, demand_pointer_sk(existing_id))
        if existing is None or existing.get("status") != "READY":
            raise BuilderError("INTERNAL_ERROR")
        _ready_build(deps, project_id, job.demand_build_id, existing_id)
        deps.logger.log(
            "INFO",
            "demand.build.completed",
            **ctx_fields,
            demandRevisionId=existing_id,
            outcome="REUSED",
            durationMs=duration_ms(),
        )
        return BuildResult("READY", correlation_id, demand_revision_id=existing_id, reused=True)

    # 8. The network, verified against the manifest checksum (1.4, 1.5).
    if net_path is None:
        net_path = _fetch_network(deps, project_id, network_revision_id, area_id)
    if deps.transit is not None:
        try:
            check_overlay_matches(deps.transit, network_revision_id)
        except TransitOverlayError:
            raise BuilderError("NETWORK_NOT_READY") from None

    # 9. Empty demand stops before any tool runs; otherwise build under a deadline.
    if _total_trips(req) == 0:
        raise BuilderError("DEMAND_EMPTY")
    deadline = t0 + deps.limits.max_demand_build_seconds - TIMEOUT_RESERVE_SECONDS
    outputs = build_artifacts(
        req,
        effective_zones(index, req.traffic_inputs),
        net_path,
        runner=deps.runner,
        workdir=deps.workdir / "build",
        deadline=deadline,
    )

    # 10. Outcome gate.
    outcome = decide_outcome(outputs.report, deps.limits)
    if outcome is not None:
        raise outcome

    # 11. Publish.
    context = PersistContext(
        project_id=project_id,
        demand_build_id=job.demand_build_id,
        request=req,
        fingerprint=fingerprint,
        correlation_id=correlation_id,
        sumo_version=sumo,
        origin=origin,
        assumptions_version=assumptions.assumptions_version if assumptions else None,
        default_profile=default_profile,
    )
    demand_revision_id = persist(context, outputs, deps)

    # 12. Done.
    deps.logger.log(
        "INFO",
        "demand.build.completed",
        **ctx_fields,
        demandRevisionId=demand_revision_id,
        outcome="READY",
        durationMs=duration_ms(),
        tripCount=outputs.report.routed_trips,
        requestedTrips=outputs.report.requested_trips,
        unroutableTrips=outputs.report.unroutable_trips,
    )
    return BuildResult("READY", correlation_id, demand_revision_id=demand_revision_id)


def _parse(model: type, name: str, raw: bytes, failure_code: str) -> Any:
    try:
        result = parse_contract(name, load_json(raw))
    except (TypeError, ValueError, json.JSONDecodeError):
        raise BuilderError(failure_code) from None
    if not result.ok or not isinstance(result.value, model):
        raise BuilderError(failure_code)
    return result.value


def load_default_inputs(raw: bytes) -> DefaultDemandInputs:
    """Parse ``raw`` as ``DefaultDemandInputs`` (the schema layer of a default build, 16.1)."""
    try:
        result = parse_contract("DefaultDemandInputs", load_json(raw))
    except (TypeError, ValueError, json.JSONDecodeError):
        raise BuilderError("VALIDATION_ERROR") from None
    if not result.ok or not isinstance(result.value, DefaultDemandInputs):
        raise BuilderError("VALIDATION_ERROR")
    return result.value


def _read_net(net_path: Path) -> Any:
    """The parsed network of a default build; any read failure is ``NETWORK_PARSE_FAILED``."""
    try:
        return sumolib.net.readNet(str(net_path), withInternal=False, withPrograms=False)
    except Exception as exc:  # noqa: BLE001 - any parser failure is the same catalogue error
        raise BuilderError("NETWORK_PARSE_FAILED") from exc


def _fetch_network(deps: Deps, project_id: str, network_revision_id: str, area_id: str) -> Path:
    ids = {
        "project_id": project_id,
        "area_id": area_id,
        "network_revision_id": network_revision_id,
    }
    manifest_raw = _read(deps, network_manifest_key(**ids), "NETWORK_NOT_READY")
    manifest = _parse(
        NetworkRevisionManifest, "NetworkRevisionManifest", manifest_raw, "NETWORK_PARSE_FAILED"
    )
    if manifest.network_revision_id != network_revision_id:
        raise BuilderError("NETWORK_NOT_READY")
    expected = next((a.checksum for a in manifest.artifacts if a.role == "network"), None)
    net_key = network_net_xml_key(**ids)
    stored = _read(deps, net_key + (".gz" if deps.network_gzip else ""), "NETWORK_NOT_READY")
    try:
        net_bytes = gzip.decompress(stored) if deps.network_gzip else stored
    except (OSError, EOFError):
        raise BuilderError("NETWORK_PARSE_FAILED") from None
    if expected is None or not _checksum_matches(net_bytes, expected):
        raise BuilderError("NETWORK_CHECKSUM_MISMATCH")
    net_path = deps.workdir / "input" / "network.net.xml"
    net_path.parent.mkdir(parents=True, exist_ok=True)
    net_path.write_bytes(net_bytes)
    return net_path


# --- persist ------------------------------------------------------------------------------


def persist(ctx: PersistContext, outputs: BuildOutputs, deps: Deps) -> str:
    """Publish one demand revision; returns the ``demandRevisionId`` the Demand_Build now names.

    Normally that is the ID assigned here. When another build of the same inputs won the claim
    race, it is the winner's ID (the build did not fail). Every other failure raises
    ``PersistError`` after the pointer and Demand_Build writes of its path are done.
    """
    store, req = deps.store, ctx.request
    demand_revision_id = deps.ids.new_demand_revision_id()  # before the first upload (1.9)
    created_at = deps.clock.now()
    uploaded: list[str] = []
    result: PublishResult | None = None
    failure: BuilderError | None = None
    try:
        keys = DemandKeys.for_revision(ctx.project_id, demand_revision_id)
        manifest = build_manifest(
            demand_revision_id=demand_revision_id,
            req=req,
            outputs=outputs,
            report=outputs.report,
            keys=keys,
            sumo_version=ctx.sumo_version,
            fingerprint=ctx.fingerprint,
            correlation_id=ctx.correlation_id,
            created_at=created_at,
            origin=ctx.origin,
            assumptions_version=ctx.assumptions_version,
            default_profile=ctx.default_profile,
        )
        manifest_body = manifest_bytes(manifest)
        for key, body, content_type in (
            (keys.od_inputs, outputs.od_inputs, _JSON),
            (keys.vtypes, outputs.vtypes, _XML),
            (keys.trips, outputs.trips, _XML),
            (keys.routes, outputs.routes, _XML),
            (keys.manifest, manifest_body, _JSON),
        ):
            deps.blobs.put_if_absent(key, body, content_type)
            uploaded.append(key)
        pointer = demand_pointer_item(
            project_id=ctx.project_id,
            demand_revision_id=demand_revision_id,
            network_revision_id=req.network_revision_id,
            zone_set_revision_id=req.zone_set_revision_id,
            demand_build_id=ctx.demand_build_id,
            input_fingerprint=ctx.fingerprint,
            status="READY",
            correlation_id=ctx.correlation_id,
            created_at=created_at,
            manifest_s3_key=keys.manifest,
            manifest_checksum=sha256_checksum(manifest_body),
            origin=ctx.origin,
            assumptions_version=ctx.assumptions_version,
        )
        claim = fingerprint_claim_item(
            project_id=ctx.project_id,
            input_fingerprint=ctx.fingerprint,
            demand_revision_id=demand_revision_id,
            created_at=created_at,
        )
        update = StatusUpdate(
            pk=project_pk(ctx.project_id),
            sk=demand_build_sk(ctx.demand_build_id),
            to="READY",
            sources=ACTIVE_STATUSES,
            set_={"demandRevisionId": demand_revision_id},
        )
        result = store.transact_publish(pointer, claim, update)
    except BuilderError as err:
        failure = err  # includes INTERNAL_ERROR from the manifest and DEMAND_BUILD_TIMEOUT
    except Exception:  # noqa: BLE001 - upload, transaction or store failure
        failure = BuilderError("DEMAND_PERSIST_FAILED")

    if failure is None and result is PublishResult.PUBLISHED:
        return demand_revision_id

    _cleanup(deps, ctx, uploaded)  # delete in reverse order; a failed delete is logged only

    if failure is None:
        return _after_rejected_publish(ctx, deps, demand_revision_id, created_at, result)

    # Anything else: the FAILED pointer first, then the guarded DBUILD -> FAILED (SIGTERM-safe).
    _put_failed_pointer(ctx, deps, demand_revision_id, created_at, failure.code)
    _fail_build_for(deps, ctx, failure)
    raise PersistError(failure, demand_revision_id)


def _cleanup(deps: Deps, ctx: PersistContext, uploaded: list[str]) -> None:
    for key in reversed(uploaded):
        try:
            deps.blobs.delete(key)
        except Exception:  # noqa: BLE001 - left for the Orphan_Sweeper (X-03)
            deps.logger.log(
                "ERROR",
                "demand.cleanup.failed",
                correlationId=ctx.correlation_id,
                projectId=ctx.project_id,
                key=key,
            )


def _put_failed_pointer(
    ctx: PersistContext, deps: Deps, demand_revision_id: str, created_at: str, code: str
) -> None:
    deps.store.put_if_absent(
        demand_pointer_item(
            project_id=ctx.project_id,
            demand_revision_id=demand_revision_id,
            network_revision_id=ctx.request.network_revision_id,
            zone_set_revision_id=ctx.request.zone_set_revision_id,
            demand_build_id=ctx.demand_build_id,
            input_fingerprint=ctx.fingerprint,
            status="FAILED",
            correlation_id=ctx.correlation_id,
            created_at=created_at,
            failure_code=code,
            origin=ctx.origin,
            assumptions_version=ctx.assumptions_version,
        )
    )


def _fail_build_for(deps: Deps, ctx: PersistContext, err: BuilderError) -> None:
    deps.store.update_status(
        project_pk(ctx.project_id),
        demand_build_sk(ctx.demand_build_id),
        "FAILED",
        ACTIVE_STATUSES,
        {"failure": to_build_failure(err)},
    )


def _after_rejected_publish(
    ctx: PersistContext,
    deps: Deps,
    demand_revision_id: str,
    created_at: str,
    result: PublishResult | None,
) -> str:
    store = deps.store
    if result is PublishResult.PROJECT_DELETING:
        # X-11: a pointer written now would outlive the Project_Deletion_Worker's listing, so no
        # Demand_Pointer is written. Only the guarded DBUILD -> FAILED (a no-op when already gone).
        err = BuilderError("DEMAND_PERSIST_FAILED")
        _fail_build_for(deps, ctx, err)
        raise PersistError(err, demand_revision_id)
    if result is PublishResult.CLAIM_EXISTS:
        # Another build of the same inputs won the race: point this build at the winner.
        claim = store.get_item(project_pk(ctx.project_id), fingerprint_claim_sk(ctx.fingerprint))
        if claim is None:
            raise PersistError(BuilderError("DEMAND_PERSIST_FAILED"), demand_revision_id)
        winner = str(claim["demandRevisionId"])
        _ready_build(deps, ctx.project_id, ctx.demand_build_id, winner)
        return winner
    # BUILD_NOT_ACTIVE: demand-build-failure already ended the build (for example after a timeout).
    # Nothing is published; the assigned ID is made visible as failed with the build's code (10.5).
    build = store.get_item(project_pk(ctx.project_id), demand_build_sk(ctx.demand_build_id))
    code = "DEMAND_PERSIST_FAILED"
    if build is not None:
        recorded = (build.get("failure") or {}).get("code")
        if isinstance(recorded, str) and recorded in ERROR_CODES:
            code = recorded
    _put_failed_pointer(ctx, deps, demand_revision_id, created_at, code)
    raise PersistError(BuilderError(code), demand_revision_id)


__all__ = [
    "ACTIVE_STATUSES",
    "BuildResult",
    "Deps",
    "JobInput",
    "PersistContext",
    "PersistError",
    "persist",
    "run_build",
]
