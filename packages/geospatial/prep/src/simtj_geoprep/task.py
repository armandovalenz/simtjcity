"""Fargate entrypoint of the Network_Preparer: ``prepare_network`` runs steps 1 to 10 of the design.

All AWS access goes through the ports of ``store.py``. A known ``PrepFailure`` or an unexpected
exception ends in the guarded ``FAILED`` update (``networkRevisionId`` removed) and exit code 2;
``READY`` is written only after the topology gates pass and every artifact is stored (2.6, 2.7).
"""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import time
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, Protocol

import osmium
from shapely.geometry import LineString
from shapely.geometry import box as shapely_box
from simtj_contracts import (
    MAX_INDEX_TRANSIT_ROUTES,
    MAX_INDEX_TRANSIT_STOPS,
    network_boundary_key,
    network_manifest_key,
    transit_catalog_original_routes_key,
    transit_stop_catalog_manifest_key,
    transit_stop_catalog_stops_key,
)

from . import status
from .artifacts import (
    CATALOG_SCHEMA_VERSION,
    SCHEMA_VERSION,
    PtStop,
    artifact_keys,
    build_feature_index,
    build_id_mapping,
    build_manifest,
    build_network_id_index,
    build_roads,
    document_bytes,
    id_mapping_for_transit,
    read_net,
    read_pt_stops,
    sha256_checksum,
)
from .boundary import BoxExtent, buffer_box, verify_boundary
from .catalog_injection import (
    InjectionParams,
    InjectionResult,
    inject_catalog_routes,
    parse_original_routes,
)
from .errors import GeoValidationError, PrepFailure
from .extract import extract_osm
from .logging import log
from .net_model import net_model_from_sumolib
from .netconvert import (
    PRUNED_EDGES_FILE,
    NetconvertPaths,
    assert_net_offset,
    build_command,
    netconvert_version,
    normalize_net_xml,
    resolve_netconvert,
    run_netconvert,
)
from .network_geometry import build_network_geometry
from .projection import Projection
from .prune import MAX_PRUNE_PASSES, edges_to_prune, unconnected_edges
from .quality import QualityMetrics, compute_metrics, manifest_quality, quality_failures
from .settings import ConversionSettings
from .sidewalks import build_sidewalks
from .store import BlobPort, DbPort, KeyExists, ParameterNotFound, ParamsPort, adapters_from_environ
from .topology import GateFailure, run_gates
from .transit import OsmRouteRelation, derive_transit_routes
from .transit_catalog.stop_catalog import read_stop_catalog

DEFAULT_FIXTURE_DIR = "/opt/simtj/fixtures/zona-rio/"
FIXTURE_S3_PREFIX_ENV = "SIMTJ_FIXTURE_S3_PREFIX"
FIXTURE_SUMS_SHA256_ENV = "SIMTJ_FIXTURE_SUMS_SHA256"
DEADLINE_MARGIN_SECONDS = 30
DEFAULT_MAX_NETWORK_EDGES = 20_000  # Limits_Parameter default (A-04)
DEFAULT_MAX_PREPARATION_SECONDS = 900  # Limits_Parameter default (A-04)
SOURCE_FILE = "source.osm.xml.gz"
SUMS_FILE = "SHA256SUMS"
ATTRIBUTION_FILE = "ATTRIBUTION.md"
EXIT_FAILED = 2

SOURCE_UNAVAILABLE = "SOURCE_UNAVAILABLE"
SOURCE_CHECKSUM_MISMATCH = "SOURCE_CHECKSUM_MISMATCH"
NETWORK_TOO_LARGE = "NETWORK_TOO_LARGE"
TOPOLOGY_INVALID = "TOPOLOGY_INVALID"
MANIFEST_INVALID = "MANIFEST_INVALID"
PREPARATION_TIMEOUT = "PREPARATION_TIMEOUT"
PREPARATION_TASK_FAILED = "PREPARATION_TASK_FAILED"
PRUNE_OPTION = "--remove-edges.input-file"

_BOUNDARY_KEY_RE = re.compile(
    r"^projects/(prj-[a-z0-9-]+)/areas/(area-[a-z0-9-]+)/revisions/(net-[a-z0-9-]+)/boundary\.geojson$"
)
_EXTRACT_DATE_RE = re.compile(r"(?im)^\W*extract date\W*:\s*(\d{4}-\d{2}-\d{2})\s*$")
_SUMS_LINE_RE = re.compile(r"^([0-9a-f]{64}) [ *](.+)$")


class Clock(Protocol):
    def monotonic(self) -> float: ...

    def now_utc(self) -> datetime: ...


class SystemClock:
    def monotonic(self) -> float:
        return time.monotonic()

    def now_utc(self) -> datetime:
        return datetime.now(UTC)


@dataclass(frozen=True)
class PrepJob:
    project_id: str
    area_id: str
    correlation_id: str
    input_key: str
    fixture_dir: Path
    work_dir: Path
    # Optional remote fixture (S3 prefix + pinned SHA-256 of its SHA256SUMS file). When set, the
    # files are downloaded into ``work_dir/fixture`` and verified there; ``fixture_dir`` is unused.
    fixture_s3_prefix: str | None = None
    fixture_sums_sha256: str | None = None


@dataclass(frozen=True)
class PrepPorts:
    blob: BlobPort
    db: DbPort
    params: ParamsPort


@dataclass(frozen=True)
class PrepOutcome:
    outcome: Literal["READY", "FAILED", "NOT_PENDING"]
    exit_code: int
    network_revision_id: str | None = None
    failure_code: str | None = None
    quality: QualityMetrics | None = None  # measured numbers of the 1.3.0 quality gates


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
class _Run:
    """Per-run context: deadline, logging with ``correlationId`` and step timing (18.3, 21.1)."""

    def __init__(self, job: PrepJob, clock: Clock) -> None:
        self.job = job
        self.clock = clock
        self.deadline: float | None = None

    def log(self, level: str, message: str, **fields: Any) -> None:
        log(
            level=level,
            message=message,
            correlationId=self.job.correlation_id,
            projectId=self.job.project_id,
            areaId=self.job.area_id,
            **fields,
        )

    def check_deadline(self) -> None:
        if self.deadline is not None and self.clock.monotonic() > self.deadline:
            raise PrepFailure(PREPARATION_TIMEOUT, "preparation exceeded its time limit")

    @contextmanager
    def step(self, name: str, *, check_deadline: bool = True) -> Iterator[None]:
        if check_deadline:
            self.check_deadline()
        started = self.clock.monotonic()
        try:
            yield
        finally:
            elapsed = int(max(0.0, self.clock.monotonic() - started) * 1000)
            self.log("info", "step finished", step=name, durationMs=elapsed)


def parse_input_key(job: PrepJob) -> str:
    """Return the ``networkRevisionId`` reserved in ``INPUT_KEY`` (GP-2); it must be canonical."""
    match = _BOUNDARY_KEY_RE.match(job.input_key)
    if match is None or (match.group(1), match.group(2)) != (job.project_id, job.area_id):
        raise PrepFailure(MANIFEST_INVALID, "input key does not name this study area")
    revision = match.group(3)
    try:
        canonical = network_boundary_key(
            project_id=job.project_id, area_id=job.area_id, network_revision_id=revision
        )
    except Exception as error:  # KeyBuilderError: malformed ID
        raise PrepFailure(MANIFEST_INVALID, "input key is not a valid boundary key") from error
    if canonical != job.input_key:
        raise PrepFailure(MANIFEST_INVALID, "input key is not canonical")
    return revision


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


_FIXTURE_PREFIX_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]*/$")
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


def fetch_fixture(blob: BlobPort, prefix: str, sums_sha256: str, dest: Path) -> Path:
    """Download a remote fixture into ``dest`` and return it, ready for ``verify_fixture``.

    ``prefix`` is an S3 key prefix ending in ``/``. ``SHA256SUMS`` is read first and must hash to
    ``sums_sha256`` (the pin kept in the repository or CDK context); it then names every other file
    to download. Names that are absolute or leave ``dest`` are refused before anything is written.
    Per-file hashes are checked afterwards by ``verify_fixture``, so a swapped object fails there.
    """
    if _FIXTURE_PREFIX_RE.match(prefix) is None or ".." in prefix.split("/"):
        raise PrepFailure(SOURCE_UNAVAILABLE, "fixture prefix is invalid")
    if _SHA256_RE.match(sums_sha256) is None:
        raise PrepFailure(SOURCE_UNAVAILABLE, "fixture checksum pin is invalid")

    def read(name: str) -> bytes:
        try:
            data = blob.get(prefix + name)
        except Exception as error:
            raise PrepFailure(
                SOURCE_UNAVAILABLE, f"fixture object cannot be read: {name}"
            ) from error
        if data is None:
            raise PrepFailure(SOURCE_UNAVAILABLE, f"fixture object is missing: {name}")
        return data

    sums = read(SUMS_FILE)
    if _sha256_hex(sums) != sums_sha256:
        raise PrepFailure(SOURCE_CHECKSUM_MISMATCH, "fixture checksum list differs from its pin")
    names: list[str] = []
    for line in sums.decode("utf-8", errors="replace").splitlines():
        if not line.strip():
            continue
        match = _SUMS_LINE_RE.match(line)
        if match is None:
            raise PrepFailure(SOURCE_UNAVAILABLE, "fixture checksum list is malformed")
        names.append(match.group(2))
    root = dest.resolve()
    targets: dict[str, Path] = {}
    for name in names:
        target = (dest / name).resolve()
        if name.startswith("/") or not target.is_relative_to(root) or target == root:
            raise PrepFailure(SOURCE_UNAVAILABLE, f"fixture file name is not allowed: {name}")
        targets[name] = target
    dest.mkdir(parents=True, exist_ok=True)
    (dest / SUMS_FILE).write_bytes(sums)
    for name, target in targets.items():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(read(name))
    return dest


def verify_fixture(fixture_dir: Path) -> tuple[bytes, str]:
    """Check the fixture copy against ``SHA256SUMS`` (2.10). Returns the uncompressed OSM source
    bytes and the extract date recorded in ``ATTRIBUTION.md``."""
    sums_path = fixture_dir / SUMS_FILE
    if not sums_path.is_file():
        raise PrepFailure(SOURCE_UNAVAILABLE, "fixture checksum list is missing")
    entries: dict[str, str] = {}
    for line in sums_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        match = _SUMS_LINE_RE.match(line)
        if match is None:
            raise PrepFailure(SOURCE_UNAVAILABLE, "fixture checksum list is malformed")
        entries[match.group(2)] = match.group(1)
    for required in (SOURCE_FILE, ATTRIBUTION_FILE):
        if required not in entries:
            raise PrepFailure(SOURCE_UNAVAILABLE, f"fixture checksum list omits {required}")
    root = fixture_dir.resolve()
    for relative, expected in sorted(entries.items()):
        target = (fixture_dir / relative).resolve()
        if not target.is_relative_to(root) or not target.is_file():
            raise PrepFailure(SOURCE_UNAVAILABLE, f"fixture file is missing: {relative}")
        if _sha256_hex(target.read_bytes()) != expected:
            raise PrepFailure(SOURCE_CHECKSUM_MISMATCH, f"fixture file differs: {relative}")
    attribution = (fixture_dir / ATTRIBUTION_FILE).read_text(encoding="utf-8")
    date = _EXTRACT_DATE_RE.search(attribution)
    if date is None:
        raise PrepFailure(SOURCE_UNAVAILABLE, "fixture extract date is not recorded")
    try:
        source = gzip.decompress((fixture_dir / SOURCE_FILE).read_bytes())
    except (OSError, EOFError) as error:
        raise PrepFailure(SOURCE_UNAVAILABLE, "fixture source cannot be decompressed") from error
    return source, date.group(1)


def read_route_relations(osm_file: Path, route_types: frozenset[str]) -> list[OsmRouteRelation]:
    """``route=*`` relations of the clipped extract, for the Transit_Route_Deriver."""
    relations: list[OsmRouteRelation] = []
    for rel in osmium.FileProcessor(str(osm_file), osmium.osm.RELATION):
        tags = {t.k: t.v for t in rel.tags}
        if tags.get("type") != "route" or tags.get("route") not in route_types:
            continue
        members = tuple((m.type, m.ref, m.role) for m in rel.members if m.type in ("n", "w"))
        relations.append(OsmRouteRelation(rel.id, tags, members))  # type: ignore[arg-type]
    return relations


@dataclass(frozen=True)
class _StopIds:
    """The one field of ``NetworkIdIndex`` the Transit_Route_Deriver reads."""

    transit_stop_ids: tuple[str, ...]


LOCAL_LIMITS_PREFIX = "/simtj/dev/limits"
LIMITS_PREFIX_ENV = "LIMITS_PARAMETER_PREFIX"


def resolve_limits_prefix(prefix: str | None, *, local: bool) -> str | None:
    """The explicit prefix (blank counts as unset); the dev default ONLY in local mode."""
    if prefix is not None and prefix.strip():
        return prefix
    return LOCAL_LIMITS_PREFIX if local else None


def require_limits_prefix(prefix: str | None) -> str:
    """Task mode never falls back to the dev limits (IR-009)."""
    if prefix is None:
        raise PrepFailure(
            PREPARATION_TASK_FAILED,
            f"{LIMITS_PREFIX_ENV} is not set; refusing to default to dev limits",
        )
    return prefix


def _read_limits(params: ParamsPort, prefix: str) -> tuple[int, int]:
    def one(name: str, default: int) -> int:
        try:
            raw = params.get(f"{prefix}/{name}")
        except ParameterNotFound:
            return default
        try:
            value = int(raw)
        except ValueError as error:
            raise PrepFailure(PREPARATION_TASK_FAILED, f"limit {name} is not an integer") from error
        if value <= 0:
            raise PrepFailure(PREPARATION_TASK_FAILED, f"limit {name} must be positive")
        return value

    return one("maxNetworkEdges", DEFAULT_MAX_NETWORK_EDGES), one(
        "maxPreparationSeconds", DEFAULT_MAX_PREPARATION_SECONDS
    )


TRANSIT_CATALOG_VERSION_ENV = "TRANSIT_CATALOG_VERSION"
TRANSIT_STOP_CATALOG_VERSION_ENV = "TRANSIT_STOP_CATALOG_VERSION"


def _read_catalog_object(blob: BlobPort, key: str) -> bytes:
    try:
        data = blob.get(key)
    except Exception as error:
        raise PrepFailure(SOURCE_UNAVAILABLE, "a transit catalog object cannot be read") from error
    if data is None:
        raise PrepFailure(SOURCE_UNAVAILABLE, "a transit catalog object is missing")
    return data


def _inject_transit_catalog(
    run: _Run,
    blob: BlobPort,
    settings: ConversionSettings,
    net: Any,
    projection: Projection,
    extent: BoxExtent,
    osm_stops: Sequence[PtStop],
    osm_routes: Sequence[Any],
) -> tuple[InjectionResult, int]:
    """Read the catalog objects (citywide, read-only) and inject their routes (DC-48).

    A catalog that was asked for but cannot be read or does not validate fails the preparation:
    a revision silently without the routes it was configured to have is worse than a failed one.
    Returns the result and the stop spacing recorded in the stop catalog manifest.
    """
    catalog_version = settings.transit_catalog_version
    stop_version = settings.transit_stop_catalog_version
    assert catalog_version is not None and stop_version is not None
    original_bytes = _read_catalog_object(
        blob, transit_catalog_original_routes_key(catalog_version=catalog_version)
    )
    stop_catalog = read_stop_catalog(
        _read_catalog_object(
            blob, transit_stop_catalog_manifest_key(stop_catalog_version=stop_version)
        ),
        _read_catalog_object(
            blob, transit_stop_catalog_stops_key(stop_catalog_version=stop_version)
        ),
        expected_version=stop_version,
        expected_route_catalog_version=catalog_version,
    )
    try:
        document = json.loads(original_bytes)
        if document.get("catalogVersion") != catalog_version:
            raise ValueError("catalogVersion differs")
        originals = parse_original_routes(document)
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        raise PrepFailure(SOURCE_UNAVAILABLE, "the original routes file is invalid") from error
    unknown = sorted(set(stop_catalog.stops_by_route) - set(originals))
    if unknown:
        raise PrepFailure(SOURCE_UNAVAILABLE, "the stop catalog names routes the catalog lacks")
    result = inject_catalog_routes(
        net,
        projection,
        extent,
        originals,
        stop_catalog,
        InjectionParams(default_headway_minutes=settings.default_headway_minutes),
    )
    total_stops = len(osm_stops) + len(result.stops)
    total_routes = len(osm_routes) + len(result.routes)
    if total_stops > MAX_INDEX_TRANSIT_STOPS or total_routes > MAX_INDEX_TRANSIT_ROUTES:
        raise PrepFailure(
            NETWORK_TOO_LARGE,
            "transit catalog injection exceeds the stop or route limit",
            ({"reason": "TRANSIT_COUNT", "ids": [], "count": max(total_stops, total_routes)},),
        )
    s = result.stats
    run.log(
        "info",
        "transit catalog injected",
        count=len(result.routes),
        metrics=(
            f"stops={len(result.stops)} routesCrossing={s.routes_crossing} "
            f"pieces={s.pieces_kept} excluded={len(result.excluded)} "
            f"unroutablePairs={s.pairs_unroutable} directionFallbacks={s.direction_fallbacks}"
        ),
    )
    return result, stop_catalog.spacing_meters


MAX_LOGGED_GATE_IDS = 20


def log_gate_failures(run: _Run, failures: Sequence[GateFailure]) -> None:
    """One error line per failed gate: reason, full count and up to 20 IDs (IDs are not PII)."""
    for failure in failures:
        run.log(
            "error",
            "topology gate failed",
            errorCode=TOPOLOGY_INVALID,
            reason=failure.reason,
            count=failure.count,
            ids=",".join(failure.ids[:MAX_LOGGED_GATE_IDS]),
        )


def _timestamp(moment: datetime) -> str:
    utc = moment.astimezone(UTC)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


def _put_or_match(blob: BlobPort, key: str, data: bytes, content_type: str) -> None:
    """Write with ``IfNoneMatch='*'``. An existing equal object counts as written (re-drive);
    a different one is never overwritten (10.2)."""
    try:
        blob.put_immutable(key, data, content_type)
    except KeyExists:
        existing = blob.get(key)
        if existing is None or sha256_checksum(existing) != sha256_checksum(data):
            raise PrepFailure(
                MANIFEST_INVALID, "an artifact with different content exists"
            ) from None


def _build_sidewalks_or_none(
    run: _Run,
    net: Any,
    id_mapping: Mapping[str, Any],
    osm_file: Path,
    revision_id: str,
    projection: Projection,
    area: BoxExtent,
) -> dict[str, Any] | None:
    """Decorative sidewalks never fail the network (proposal section 7.5).

    A build that raises or yields no feature is reported as absent in the log, and the manifest
    simply has no ``sidewalks`` entry. Readers then use their own fallback.
    """
    try:
        result = build_sidewalks(
            net,
            id_mapping,
            osm_file,
            network_revision_id=revision_id,
            projection=projection,
            area=area,
        )
    except Exception:
        run.log("warn", "sidewalks build failed; artifact omitted", errorCode="SIDEWALKS_FAILED")
        return None
    if not result.document["features"]:
        run.log("warn", "sidewalks build is empty; artifact omitted")
        return None
    run.log("info", "sidewalk lines built", count=result.sidewalk_count)
    run.log("info", "mapped crossings built", count=result.crossing_count)
    if result.dropped_features:
        run.log(
            "warn", "sidewalk features dropped at the feature cap", count=result.dropped_features
        )
    return result.document


# ---------------------------------------------------------------------------
# prepare_network
# ---------------------------------------------------------------------------
def prepare_network(
    job: PrepJob,
    ports: PrepPorts,
    settings: ConversionSettings,
    clock: Clock,
    *,
    limits_prefix: str | None = None,
    local: bool = False,
) -> PrepOutcome:
    run = _Run(job, clock)
    pk, sk = status.study_area_key(job.project_id, job.area_id)
    try:
        item = ports.db.get_item(pk, sk)
    except Exception:
        run.log("error", "study area could not be read", errorCode=PREPARATION_TASK_FAILED)
        return PrepOutcome("FAILED", EXIT_FAILED, failure_code=PREPARATION_TASK_FAILED)
    if item is None or item.get("status") != "PENDING":
        run.log("info", "study area is not PENDING", outcome="NOT_PENDING")
        return PrepOutcome("NOT_PENDING", 0)
    try:
        return _prepare(
            run, item, ports, settings, resolve_limits_prefix(limits_prefix, local=local)
        )
    except PrepFailure as failure:
        code, reasons = failure.code, failure.reasons
    except Exception:
        # Details stay out of the item and the log (18.2); the code is the signal.
        code, reasons = PREPARATION_TASK_FAILED, ()
    run.log("error", "preparation failed", outcome="FAILED", errorCode=code)
    status.to_failed(ports.db, job.project_id, job.area_id, code, reasons)
    return PrepOutcome("FAILED", EXIT_FAILED, failure_code=code)


def _prepare(
    run: _Run,
    item: Mapping[str, Any],
    ports: PrepPorts,
    settings: ConversionSettings,
    limits_prefix: str | None,
) -> PrepOutcome:
    job, clock = run.job, run.clock
    started = clock.monotonic()

    # Step 1: PENDING -> PREPARING.
    with run.step("claim", check_deadline=False):
        if item.get("boundaryS3Key") != job.input_key:
            raise PrepFailure(MANIFEST_INVALID, "boundary key differs from the job input")
        revision_id = parse_input_key(job)
        try:
            study_box = BoxExtent(*[float(v) for v in item["bboxWgs84"]])
        except (KeyError, TypeError, ValueError, GeoValidationError) as error:
            raise PrepFailure(MANIFEST_INVALID, "study area box is invalid") from error
        if not status.to_preparing(ports.db, job.project_id, job.area_id):
            run.log("info", "study area is not PENDING", outcome="NOT_PENDING")
            return PrepOutcome("NOT_PENDING", 0)

    # Step 2: limits and deadline.
    with run.step("limits", check_deadline=False):
        max_edges, max_seconds = _read_limits(ports.params, require_limits_prefix(limits_prefix))
        run.deadline = started + max(0, max_seconds - DEADLINE_MARGIN_SECONDS)

    # Step 3: fixture checksums.
    with run.step("verify-fixture"):
        fixture_dir = job.fixture_dir
        if job.fixture_s3_prefix is not None:
            fixture_dir = fetch_fixture(
                ports.blob,
                job.fixture_s3_prefix,
                job.fixture_sums_sha256 or "",
                job.work_dir / "fixture",
            )
        source_bytes, extract_date = verify_fixture(fixture_dir)

    # Step 4: Buffered_Boundary.
    with run.step("buffer"):
        buffered = buffer_box(study_box, settings.buffer_meters)

    # Step 5: complete-ways extract.
    work = job.work_dir
    fixture_source = work / "fixture-source.osm.xml"
    fixture_source.write_bytes(source_bytes)
    paths = NetconvertPaths(
        work / "source.osm.xml", work / "network.net.xml", work / "stops.xml", work / "lines.xml"
    )
    with run.step("extract"):
        try:
            extract_osm(fixture_source, paths.osm_file, buffered, settings)
        except GeoValidationError as error:
            raise PrepFailure(SOURCE_UNAVAILABLE, "fixture source cannot be extracted") from error

    # Step 6: netconvert, edge cap.
    with run.step("netconvert"):
        binary = resolve_netconvert()
        if binary is None:
            raise PrepFailure("NETCONVERT_FAILED", "netconvert is not available")
        version = netconvert_version(binary)

        def convert(conversion: ConversionSettings) -> Any:
            for output in (paths.net_file, paths.stops_file, paths.lines_file):
                output.unlink(missing_ok=True)
            run_netconvert(
                build_command(conversion, paths, binary),
                correlation_id=job.correlation_id,
                timeout_seconds=max(1.0, run.deadline - clock.monotonic()),
            )
            normalize_net_xml(paths.net_file)
            assert_net_offset(paths.net_file)
            return read_net(paths.net_file)

        net = convert(settings)
        normal_edges = [e for e in net.getEdges(withInternal=True) if e.getFunction() == ""]
        if len(normal_edges) > max_edges:
            raise PrepFailure(
                NETWORK_TOO_LARGE,
                "network exceeds the edge limit",
                ({"reason": "EDGE_COUNT", "ids": [], "count": len(normal_edges)},),
            )

    projection = Projection(settings.projection)
    study_geom = shapely_box(study_box.west, study_box.south, study_box.east, study_box.north)

    def in_study_area(edge: Any) -> bool:
        coords = [projection.to_wgs84(x, y) for x, y, *_ in edge.getShape()]
        return len(coords) >= 2 and bool(LineString(coords).intersects(study_geom))

    # Step 6a: prune unreachable stubs (9.3a). Each pass re-runs netconvert on the same extract
    # without the stubs, so junctions and signal programs are rebuilt consistently. Islands and
    # edges unconnected from the start are kept, and the gates below still reject them.
    if settings.prune_unreachable_stubs:
        with run.step("prune"):
            baseline = unconnected_edges(net_model_from_sumolib(net, lambda _edge: False))
            pruned: set[str] = set()
            for _ in range(MAX_PRUNE_PASSES):
                extra = edges_to_prune(
                    net_model_from_sumolib(
                        net, in_study_area if settings.prune_margin_islands else lambda _edge: False
                    ),
                    baseline,
                    settings.prune_margin_islands,
                )
                if not extra - pruned:
                    break
                pruned |= extra
                (work / PRUNED_EDGES_FILE).write_text("".join(f"{e}\n" for e in sorted(pruned)))
                settings = replace(
                    settings,
                    netconvert_options=tuple(
                        o for o in settings.netconvert_options if o[0] != PRUNE_OPTION
                    )
                    + ((PRUNE_OPTION, PRUNED_EDGES_FILE),),
                )
                net = convert(settings)
            normal_edges = [e for e in net.getEdges(withInternal=True) if e.getFunction() == ""]
            run.log("info", "unreachable stubs pruned", count=len(pruned))

    # Step 7: PREPARING -> VALIDATING, topology gates.
    with run.step("validate"):
        if not status.to_validating(ports.db, job.project_id, job.area_id):
            raise PrepFailure(PREPARATION_TASK_FAILED, "study area left PREPARING")

        def is_boundary_node(node: Any) -> bool:
            """On or outside the Buffered_Boundary: a cut approach road ends here."""
            lon, lat = projection.to_wgs84(*node.getCoord()[:2])
            return not (
                buffered.west < lon < buffered.east and buffered.south < lat < buffered.north
            )

        model = net_model_from_sumolib(net, in_study_area, is_boundary_node)
        failures = run_gates(model, settings)
        corners = [
            projection.to_local(buffered.west, buffered.south),
            projection.to_local(buffered.east, buffered.north),
        ]
        metrics, affected = compute_metrics(
            model, reference_diagonal_meters=math.dist(corners[0], corners[1])
        )
        run.log("info", "network quality metrics", metrics=metrics.as_log_text())
        failures += quality_failures(metrics, affected, settings)
        if failures:
            log_gate_failures(run, failures)
            raise PrepFailure(
                TOPOLOGY_INVALID,
                "topology gates failed",
                tuple({"reason": f.reason, "ids": list(f.ids), "count": f.count} for f in failures),
            )
    # Step 8: artifacts.
    with run.step("build-artifacts"):
        stored_boundary = ports.blob.get(job.input_key)
        if stored_boundary is None:
            raise PrepFailure(MANIFEST_INVALID, "boundary object is missing")
        try:
            verify_boundary(stored_boundary, study_box)
        except GeoValidationError as error:
            raise PrepFailure(
                MANIFEST_INVALID, "boundary object differs from the study area"
            ) from error
        stops = read_pt_stops(paths.stops_file, [e.getID() for e in normal_edges])
        id_mapping = build_id_mapping(net, revision_id, stops)
        derivation = None
        if settings.include_transit:
            derivation = derive_transit_routes(
                read_route_relations(paths.osm_file, frozenset(settings.transit_route_types)),
                _StopIds(tuple(s.stop_id for s in stops)),  # type: ignore[arg-type]
                id_mapping_for_transit(id_mapping),
                settings.default_headway_minutes,
            )
        routes = derivation.routes if derivation else ()
        # DC-48: catalog routes become base routes. Absent catalog = nothing below runs, and the
        # documents keep schema 1.0.0 and their exact bytes.
        injection: InjectionResult | None = None
        stop_spacing: int | None = None
        schema_version = SCHEMA_VERSION
        if settings.uses_transit_catalog:
            with run.step("transit-catalog"):
                injection, stop_spacing = _inject_transit_catalog(
                    run, ports.blob, settings, net, projection, buffered, stops, routes
                )
            stops = tuple(sorted([*stops, *injection.stops], key=lambda s: s.stop_id))
            routes = tuple(sorted([*routes, *injection.routes], key=lambda r: r.route_id))
            schema_version = CATALOG_SCHEMA_VERSION
            id_mapping = build_id_mapping(net, revision_id, stops, schema_version=schema_version)
        geometry = build_network_geometry(
            paths.net_file,
            net,
            network_revision_id=revision_id,
            projection=projection,
            sumo_version=version,
        )
        if geometry.skipped_connections:
            run.log("info", "connections left out of geometry", count=geometry.skipped_connections)
        bbox = (buffered.west, buffered.south, buffered.east, buffered.north)
        documents: dict[str, dict[str, Any]] = {
            "roads": build_roads(
                net,
                network_revision_id=revision_id,
                projection=projection,
                study_box=study_box,
                stops=stops,
                transit_routes=routes,
                gap_bound_meters=settings.road_gap_bound_meters,
                schema_version=schema_version,
            ),
            "conversionSettings": settings.to_document(
                netconvert_version=version,
                transit_route_headway_sources=(
                    *(derivation.headway_sources if derivation else ()),
                    *(injection.headway_sources if injection else ()),
                ),
                excluded_transit_routes=derivation.excluded if derivation else (),
                excluded_catalog_routes=injection.excluded if injection else (),
                stop_spacing_meters=stop_spacing,
            ),
            "idMapping": id_mapping,
            "networkIdIndex": build_network_id_index(net, revision_id, stops, routes),
            "networkGeometry": geometry.document,
            "featureIndex": build_feature_index(
                net,
                network_revision_id=revision_id,
                projection=projection,
                bbox_wgs84=bbox,
                gap_bound_meters=settings.road_gap_bound_meters,
            ),
        }
        artifact_bytes: dict[str, bytes] = {k: document_bytes(v) for k, v in documents.items()}
        sidewalks = _build_sidewalks_or_none(
            run, net, id_mapping, paths.osm_file, revision_id, projection, buffered
        )
        if sidewalks is not None:
            artifact_bytes["sidewalks"] = document_bytes(sidewalks)
        artifact_bytes["boundary"] = stored_boundary
        artifact_bytes["sourceOsm"] = paths.osm_file.read_bytes()
        artifact_bytes["network"] = paths.net_file.read_bytes()
        manifest = build_manifest(
            project_id=job.project_id,
            area_id=job.area_id,
            network_revision_id=revision_id,
            artifact_bytes=artifact_bytes,
            bbox_wgs84=bbox,
            settings=settings,
            netconvert_version=version,
            created_at=_timestamp(clock.now_utc()),
            extract_date=extract_date,
            edge_count=len(id_mapping["edges"]),
            junction_count=len(id_mapping["junctions"]),
            quality=manifest_quality(metrics),
        )

    # Step 9: S3 first, manifest last. boundary.geojson already exists and is not rewritten.
    with run.step("write-artifacts"):
        keys = artifact_keys(job.project_id, job.area_id, revision_id)
        content_types = {
            "sourceOsm": "application/xml",
            "network": "application/xml",
        }
        for role in (
            "sourceOsm",
            "network",
            "roads",
            "conversionSettings",
            "idMapping",
            "networkIdIndex",
            "featureIndex",
            "networkGeometry",
            "sidewalks",
        ):
            if role == "sidewalks" and role not in artifact_bytes:
                continue  # sidewalks are optional; the manifest does not list a missing one
            _put_or_match(
                ports.blob,
                keys[role],
                artifact_bytes[role],
                content_types.get(role, "application/json"),
            )
        manifest_key = network_manifest_key(
            project_id=job.project_id, area_id=job.area_id, network_revision_id=revision_id
        )
        _put_or_match(ports.blob, manifest_key, document_bytes(manifest), "application/json")

    # Step 10: VALIDATING -> READY, only now.
    with run.step("finish"):
        if not status.to_ready(ports.db, job.project_id, job.area_id, revision_id):
            raise PrepFailure(PREPARATION_TASK_FAILED, "study area left VALIDATING")
    run.log("info", "network revision ready", outcome="READY", networkRevisionId=revision_id)
    return PrepOutcome("READY", 0, network_revision_id=revision_id, quality=metrics)


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------
def main(
    environ: Mapping[str, str] | None = None,
    *,
    ports: PrepPorts | None = None,
    clock: Clock | None = None,
    work_dir: Path | None = None,
) -> int:
    """Read the job from the environment and run it; returns the process exit code."""
    env = os.environ if environ is None else environ
    try:
        job_fields = {
            name: env[name] for name in ("PROJECT_ID", "CORRELATION_ID", "JOB_ID", "INPUT_KEY")
        }
    except KeyError:
        log(
            level="error",
            message="job environment is incomplete",
            correlationId=env.get("CORRELATION_ID", "unknown"),
            errorCode=PREPARATION_TASK_FAILED,
        )
        return EXIT_FAILED
    if ports is None:
        try:
            blob, db, params = adapters_from_environ(env)
        except KeyError:
            log(
                level="error",
                message="storage environment is incomplete",
                correlationId=job_fields["CORRELATION_ID"],
                errorCode=PREPARATION_TASK_FAILED,
            )
            return EXIT_FAILED
        ports = PrepPorts(blob, db, params)
    fixture_dir = Path(env.get("SIMTJ_FIXTURE_DIR", DEFAULT_FIXTURE_DIR))
    fixture_s3_prefix = (env.get(FIXTURE_S3_PREFIX_ENV) or "").strip() or None
    fixture_sums_sha256 = (env.get(FIXTURE_SUMS_SHA256_ENV) or "").strip() or None
    if (fixture_s3_prefix is None) != (fixture_sums_sha256 is None):
        # One alone is a configuration error, never a silent fall back to the baked fixture.
        log(
            level="error",
            message="remote fixture configuration is incomplete",
            correlationId=job_fields["CORRELATION_ID"],
            errorCode=PREPARATION_TASK_FAILED,
        )
        return EXIT_FAILED
    prefix = env.get(LIMITS_PREFIX_ENV)
    # DC-48: both unset (or blank) = no catalog routes. Both set = inject them. One alone is a
    # configuration error, not a silent downgrade.
    catalog_versions = {
        name: value
        for name, key in (
            ("transit_catalog_version", TRANSIT_CATALOG_VERSION_ENV),
            ("transit_stop_catalog_version", TRANSIT_STOP_CATALOG_VERSION_ENV),
        )
        if (value := (env.get(key) or "").strip())
    }
    try:
        settings = ConversionSettings(**catalog_versions)  # no catalog: ConversionSettings()
    except ValueError:
        log(
            level="error",
            message="transit catalog configuration is invalid",
            correlationId=job_fields["CORRELATION_ID"],
            errorCode=PREPARATION_TASK_FAILED,
        )
        return EXIT_FAILED

    def run(directory: Path) -> int:
        job = PrepJob(
            project_id=job_fields["PROJECT_ID"],
            area_id=job_fields["JOB_ID"],
            correlation_id=job_fields["CORRELATION_ID"],
            input_key=job_fields["INPUT_KEY"],
            fixture_dir=fixture_dir,
            work_dir=directory,
            fixture_s3_prefix=fixture_s3_prefix,
            fixture_sums_sha256=fixture_sums_sha256,
        )
        outcome = prepare_network(
            job, ports, settings, clock or SystemClock(), limits_prefix=prefix
        )
        return outcome.exit_code

    if work_dir is not None:
        return run(work_dir)
    with tempfile.TemporaryDirectory(prefix="simtj-prep-") as directory:
        return run(Path(directory))


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
