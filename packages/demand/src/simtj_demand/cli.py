"""Command line of the Demand_Builder (task 12.7, design "CLI").

``build-local`` builds one demand revision from directories, with no AWS call: a filesystem
``Blobs``, an in-memory ``Store`` seeded from the given network and zone set directories, and the
real SUMO tools. ``rebuild-fixture`` rebuilds ``fixtures/zona-rio/demand/`` from its committed
``manifest.json`` and ``od-inputs.json`` (SD-13). All demand built here is synthetic: there is no
option that sets ``synthetic`` or marks volumes as observed, and ``--synthetic``,
``--no-synthetic`` and ``--observed`` are rejected with ``VALIDATION_ERROR`` at ``/synthetic``
(requirement 7.3). Any other unknown option is a usage error (exit 2).

Extension point (task 13, ``check-routes``): add one ``register(Command(...))`` call at the bottom
of the "commands" section. A ``Command`` supplies its name, a function that adds its arguments to
a subparser, and a ``run(args, io)`` function returning the exit code. ``main`` needs no change.

Exit codes: 0 success, 1 failure (an Error_Envelope with the ``correlationId`` is the last line on
stderr), 2 usage error. Logs go to stderr, results to stdout.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
import tempfile
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final, TextIO

from simtj_contracts import (
    DemandOdInputs,
    DemandRevisionManifest,
    NetworkRevisionManifest,
    ZoneSetManifest,
    demand_build_inputs_key,
    network_manifest_key,
    network_net_xml_key,
    parse_contract,
    project_items_partition_value,
    zone_set_geojson_key,
    zone_set_manifest_key,
    zone_set_taz_key,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import load_json, to_wire

from simtj_demand.aws_store import area_sk, demand_build_sk, project_pk, zone_set_sk
from simtj_demand.errors import BuilderError, make_issue, to_error_envelope
from simtj_demand.limits import local_limits
from simtj_demand.logging import JsonLogger
from simtj_demand.manifest import sha256_checksum
from simtj_demand.orchestrator import Deps, JobInput, run_build
from simtj_demand.ports import AlreadyExists
from simtj_demand.routability import RoutabilityReport, check_route_file
from simtj_demand.sumo_tools import SubprocessToolRunner, sumo_version
from simtj_demand.task import SystemClock, UlidIdSource
from simtj_demand.testing.fakes import InMemoryStore
from simtj_demand.transit_overlay import (
    OVERLAY_FILES,
    TransitOverlay,
    TransitOverlayError,
    load_transit_overlay,
)

REPO_ROOT: Final = Path(__file__).resolve().parents[4]
DEFAULT_FIXTURE_DIR: Final = REPO_ROOT / "fixtures" / "zona-rio" / "demand"
DEFAULT_NETWORK_DIR: Final = REPO_ROOT / "fixtures" / "zona-rio" / "reference"
DEFAULT_ZONE_SET_DIR: Final = REPO_ROOT / "fixtures" / "zona-rio" / "zones"

LOCAL_BUILD_ID: Final = "dbuild-local"
CHECKSUMS_FILE: Final = "CHECKSUMS"

# The five files of a demand revision and their roles (SD-13).
DEMAND_FILES: Final[Mapping[str, str]] = {
    "manifest.json": "manifest",
    "od-inputs.json": "odInputs",
    "routes.rou.xml": "routes",
    "trips.trips.xml": "trips",
    "vtypes.add.xml": "vtypes",
}

# Options that would set or deny the synthetic label (7.3).
REJECTED_FLAGS: Final[frozenset[str]] = frozenset({"--synthetic", "--no-synthetic", "--observed"})

_TIMESTAMP: Final = re.compile(
    r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$"
)
_DEMAND_ID: Final = re.compile(r"^demand-[a-z0-9-]{1,100}$")


@dataclass(frozen=True)
class IO:
    """Output streams, injectable for tests."""

    out: TextIO
    err: TextIO


@dataclass(frozen=True)
class Command:
    """One sub-command: ``configure`` adds its arguments, ``run`` returns the exit code."""

    name: str
    help: str
    configure: Callable[[argparse.ArgumentParser], None]
    run: Callable[[argparse.Namespace, IO], int]


COMMANDS: dict[str, Command] = {}


def register(command: Command) -> None:
    if command.name in COMMANDS:
        raise ValueError(f"command already registered: {command.name}")
    COMMANDS[command.name] = command


# --- output ----------------------------------------------------------------------------------


def _emit_error(err: BuilderError, correlation_id: str, io: IO) -> int:
    """The Error_Envelope (with ``correlationId``) as the last stderr line (requirement 10.1)."""
    envelope = to_wire(to_error_envelope(err, correlation_id))
    io.err.write(canonical_json(envelope) + "\n")
    io.err.flush()
    return 1


def _emit_json(value: Any, stream: TextIO) -> None:
    stream.write(canonical_json(value) + "\n")
    stream.flush()


# --- local blobs, clock ----------------------------------------------------------------------


class DirectoryBlobs:
    """``Blobs`` for local mode: seeded read-only objects, and writes into ``out_dir``.

    A written key lands at ``out_dir/<last key segment>``: the five demand files have distinct
    names, so the output directory has the layout of ``fixtures/zona-rio/demand/``.
    ``put_if_absent`` uses exclusive creation, so an existing file raises
    ``AlreadyExists`` (keys are immutable).
    """

    def __init__(self, seeded: Mapping[str, bytes], out_dir: Path) -> None:
        self._seeded = dict(seeded)
        self._out = out_dir

    def _path(self, key: str) -> Path:
        return self._out / key.rsplit("/", 1)[-1]

    def get(self, key: str) -> bytes:
        if key in self._seeded:
            return self._seeded[key]
        path = self._path(key)
        if not path.is_file():
            raise KeyError(key)
        return path.read_bytes()

    def put_if_absent(self, key: str, body: bytes, content_type: str) -> None:
        del content_type
        self._out.mkdir(parents=True, exist_ok=True)
        try:
            with self._path(key).open("xb") as handle:
                handle.write(body)
        except FileExistsError:
            raise AlreadyExists(key) from None

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)


class FixedClock(SystemClock):
    """The real clock, except ``now()`` returns ``created_at`` when one is given."""

    def __init__(self, created_at: str | None) -> None:
        self._created_at = created_at

    def now(self) -> str:
        return self._created_at if self._created_at is not None else super().now()


class LocalIds(UlidIdSource):
    """Real ID source with optional fixed values (the fixture rebuild reuses the committed ones)."""

    def __init__(self, demand_revision_id: str | None, correlation_id: str | None) -> None:
        self._demand_revision_id = demand_revision_id
        self._correlation_id = correlation_id

    def new_demand_revision_id(self) -> str:
        return self._demand_revision_id or super().new_demand_revision_id()

    def new_correlation_id(self) -> str:
        return self._correlation_id or super().new_correlation_id()


# --- local build -----------------------------------------------------------------------------


def _read_file(path: Path, code: str) -> bytes:
    try:
        return path.read_bytes()
    except OSError:
        raise BuilderError(code) from None


def _parse_manifest(model: type, name: str, raw: bytes, code: str) -> Any:
    try:
        result = parse_contract(name, load_json(raw))
    except (TypeError, ValueError):
        raise BuilderError(code) from None
    if not result.ok or not isinstance(result.value, model):
        raise BuilderError(code)
    return result.value


def _inputs_assumptions_version(inputs_bytes: bytes) -> str:
    """The ``assumptionsVersion`` a ``DefaultDemandInputs`` document names (it picks the table)."""
    version = load_json(inputs_bytes).get("assumptionsVersion")
    if not isinstance(version, str):
        raise BuilderError("VALIDATION_ERROR")
    return version


def seed_local_world(
    request_bytes: bytes, network_dir: Path, zone_set_dir: Path, *, origin: str = "USER"
) -> tuple[InMemoryStore, dict[str, bytes], JobInput, bool]:
    """Seed an in-memory store and bucket image from the two directories.

    The network directory holds ``manifest.json`` and ``network.net.xml.gz`` (or ``.net.xml``); the
    zone set directory holds ``manifest.json``, ``zones.geojson`` and ``zones.taz.xml``. Returns the
    store, the readable objects, the job and whether the network is gzip-compressed.
    """
    net_raw = _read_file(network_dir / "manifest.json", "NETWORK_NOT_READY")
    net_manifest = _parse_manifest(
        NetworkRevisionManifest, "NetworkRevisionManifest", net_raw, "NETWORK_PARSE_FAILED"
    )
    zone_raw = _read_file(zone_set_dir / "manifest.json", "ZONE_SET_NOT_READY")
    zone_manifest = _parse_manifest(
        ZoneSetManifest, "ZoneSetManifest", zone_raw, "ZONE_SET_NOT_READY"
    )
    project_id, area_id = net_manifest.project_id, net_manifest.area_id
    gzipped = (network_dir / "network.net.xml.gz").is_file()
    net_file = network_dir / ("network.net.xml.gz" if gzipped else "network.net.xml")
    net_ids = {
        "project_id": project_id,
        "area_id": area_id,
        "network_revision_id": net_manifest.network_revision_id,
    }
    zone_ids = {
        "project_id": project_id,
        "area_id": area_id,
        "zone_set_revision_id": zone_manifest.zone_set_revision_id,
    }
    input_key = demand_build_inputs_key(project_id=project_id, demand_build_id=LOCAL_BUILD_ID)
    objects = {
        network_manifest_key(**net_ids): net_raw,
        network_net_xml_key(**net_ids) + (".gz" if gzipped else ""): _read_file(
            net_file, "NETWORK_NOT_READY"
        ),
        zone_set_manifest_key(**zone_ids): zone_raw,
        zone_set_geojson_key(**zone_ids): _read_file(
            zone_set_dir / "zones.geojson", "ZONE_SET_NOT_READY"
        ),
        zone_set_taz_key(**zone_ids): _read_file(
            zone_set_dir / "zones.taz.xml", "ZONE_SET_NOT_READY"
        ),
        input_key: request_bytes,
    }
    items_pk = project_items_partition_value(project_id=project_id)
    default_area: dict[str, Any] = (
        {
            "defaultDemand": {
                "status": "PENDING",
                "assumptionsVersion": _inputs_assumptions_version(request_bytes),
            }
        }
        if origin == "DEFAULT"
        else {}
    )
    store = InMemoryStore()
    for sk, body in (
        ("META", {}),
        (
            area_sk(area_id),
            {
                "areaId": area_id,
                "status": "READY",
                "networkRevisionId": net_manifest.network_revision_id,
                **default_area,
            },
        ),
        (
            zone_set_sk(zone_manifest.zone_set_revision_id),
            {
                "projectId": project_id,
                "areaId": zone_manifest.area_id,
                "networkRevisionId": zone_manifest.network_revision_id,
                "zoneSetRevisionId": zone_manifest.zone_set_revision_id,
                "status": "READY",
                "manifestChecksum": sha256_checksum(zone_raw),
            },
        ),
        (
            demand_build_sk(LOCAL_BUILD_ID),
            {
                "demandBuildId": LOCAL_BUILD_ID,
                "projectId": project_id,
                "zoneSetRevisionId": zone_manifest.zone_set_revision_id,
                "networkRevisionId": net_manifest.network_revision_id,
                "status": "PENDING",
                **({"origin": "DEFAULT"} if origin == "DEFAULT" else {}),
            },
        ),
    ):
        store.seed({"PK": project_pk(project_id), "SK": sk, "ProjectItemsPK": items_pk, **body})
    job = JobInput(project_id=project_id, demand_build_id=LOCAL_BUILD_ID, input_key=input_key)
    return store, objects, job, gzipped


def local_build(
    *,
    request_bytes: bytes,
    network_dir: Path,
    zone_set_dir: Path,
    out_dir: Path,
    demand_revision_id: str | None,
    created_at: str | None,
    correlation_id: str | None,
    io: IO,
    transit_dir: Path | None = None,
    origin: str = "USER",
) -> tuple[int, str]:
    """Run one local build; returns ``(exit code, correlationId)``. Writes the five files.
    With ``transit_dir`` (a ``simtj_geoprep.transit_catalog`` application directory) the three
    transit overlay files are also copied to ``out_dir``; without it the build is unchanged.
    ``origin`` ``DEFAULT`` makes ``request_bytes`` a ``DefaultDemandInputs`` object (D-15).
    """
    ids = LocalIds(demand_revision_id, correlation_id)
    correlation = correlation_id or ids.new_correlation_id()
    overlay: TransitOverlay | None = None
    if transit_dir is not None:
        try:
            overlay = load_transit_overlay(transit_dir)
        except TransitOverlayError:
            return _emit_error(BuilderError("VALIDATION_ERROR"), correlation, io), correlation
    workdir = Path(tempfile.mkdtemp())
    try:
        store, objects, job, gzipped = seed_local_world(
            request_bytes, network_dir, zone_set_dir, origin=origin
        )
        deps = Deps(
            store=store,
            blobs=DirectoryBlobs(objects, out_dir),
            runner=SubprocessToolRunner(),
            clock=FixedClock(created_at),
            ids=ids,
            logger=JsonLogger(correlation, io.err),
            limits=local_limits(),
            workdir=workdir,
            sumo_version=lambda: sumo_version(dict(os.environ)),
            network_gzip=gzipped,
            transit=overlay,
        )
        result = run_build(
            JobInput(
                job.project_id,
                job.demand_build_id,
                job.input_key,
                correlation,
                origin if origin == "DEFAULT" else None,
            ),
            deps,
        )
    except BuilderError as err:
        return _emit_error(err, correlation, io), correlation
    except Exception:  # noqa: BLE001 - the cause is never printed (no raw content)
        return _emit_error(BuilderError("INTERNAL_ERROR"), correlation, io), correlation
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    if result.status != "READY" or result.demand_revision_id is None:
        error = result.error or BuilderError("INTERNAL_ERROR")
        return _emit_error(error, result.correlation_id, io), correlation
    if overlay is not None:
        for name, body in overlay.files().items():
            (out_dir / name).write_bytes(body)
    return 0, result.correlation_id


def _checksums_of(directory: Path) -> dict[str, str]:
    return {
        name: sha256_checksum((directory / name).read_bytes())
        for name in DEMAND_FILES
        if (directory / name).is_file()
    }


# --- commands: build-local -----------------------------------------------------------------------


def _usage_error(parser: argparse.ArgumentParser, message: str) -> None:
    parser.error(message)


def _configure_build_local(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--request", type=Path, required=True, help="DemandRequest JSON file")
    parser.add_argument("--network", type=Path, required=True, help="network revision directory")
    parser.add_argument("--zone-set", type=Path, required=True, help="zone set directory")
    parser.add_argument("--out", type=Path, required=True, help="output directory (five files)")
    parser.add_argument(
        "--transit-dir",
        type=Path,
        default=None,
        help="optional transit overlay directory (SYNTHETIC headways); copied beside the demand",
    )
    _add_identity_options(parser)


def _add_identity_options(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--demand-revision-id", default=None)
    parser.add_argument("--created-at", default=None)
    parser.add_argument("--correlation-id", default=None)


def _check_identity(args: argparse.Namespace, parser: argparse.ArgumentParser) -> None:
    if args.demand_revision_id is not None and not _DEMAND_ID.fullmatch(args.demand_revision_id):
        _usage_error(parser, "--demand-revision-id must look like demand-<id>")
    if args.created_at is not None and not _TIMESTAMP.fullmatch(args.created_at):
        _usage_error(parser, "--created-at must be YYYY-MM-DDTHH:MM:SS.mmmZ")


def _run_build_local(args: argparse.Namespace, io: IO) -> int:
    ids = UlidIdSource()
    correlation = args.correlation_id or ids.new_correlation_id()
    try:
        request_bytes = args.request.read_bytes()
    except OSError:
        return _emit_error(BuilderError("VALIDATION_ERROR"), correlation, io)
    code, correlation = local_build(
        request_bytes=request_bytes,
        network_dir=args.network,
        zone_set_dir=args.zone_set,
        out_dir=args.out,
        demand_revision_id=args.demand_revision_id,
        created_at=args.created_at,
        correlation_id=correlation,
        io=io,
        transit_dir=args.transit_dir,
    )
    if code == 0:
        manifest = load_json((args.out / "manifest.json").read_bytes())
        _emit_json(
            {
                "demandRevisionId": manifest["demandRevisionId"],
                "synthetic": True,
                "dataLabel": "SYNTHETIC_DEMAND",
                "out": str(args.out),
                "checksums": _checksums_of(args.out),
                **(
                    {"transit": {"syntheticHeadway": True, "files": list(OVERLAY_FILES)}}
                    if args.transit_dir is not None
                    else {}
                ),
            },
            io.out,
        )
    return code


register(
    Command(
        "build-local",
        "build a demand revision from local directories",
        _configure_build_local,
        _run_build_local,
    )
)


# --- commands: build-default ---------------------------------------------------------------------
def _configure_build_default(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--inputs", type=Path, required=True, help="DefaultDemandInputs JSON file")
    parser.add_argument("--network", type=Path, required=True, help="network revision directory")
    parser.add_argument("--zone-set", type=Path, required=True, help="default zone set directory")
    parser.add_argument("--out", type=Path, required=True, help="output directory (five files)")
    _add_identity_options(parser)


def _run_build_default(args: argparse.Namespace, io: IO) -> int:
    """Build the default synthetic demand of D-15 from local directories (no AWS call)."""
    ids = UlidIdSource()
    correlation = args.correlation_id or ids.new_correlation_id()
    try:
        inputs_bytes = args.inputs.read_bytes()
    except OSError:
        return _emit_error(BuilderError("VALIDATION_ERROR"), correlation, io)
    code, correlation = local_build(
        request_bytes=inputs_bytes,
        network_dir=args.network,
        zone_set_dir=args.zone_set,
        out_dir=args.out,
        demand_revision_id=args.demand_revision_id,
        created_at=args.created_at,
        correlation_id=correlation,
        io=io,
        origin="DEFAULT",
    )
    if code == 0:
        manifest = load_json((args.out / "manifest.json").read_bytes())
        _emit_json(
            {
                "demandRevisionId": manifest["demandRevisionId"],
                "origin": "DEFAULT",
                "assumptionsVersion": manifest["assumptionsVersion"],
                "synthetic": True,
                "dataLabel": "SYNTHETIC_DEMAND",
                "out": str(args.out),
                "checksums": _checksums_of(args.out),
            },
            io.out,
        )
    return code


register(
    Command(
        "build-default",
        "build the default synthetic demand revision from local directories (D-15)",
        _configure_build_default,
        _run_build_default,
    )
)


# --- commands: rebuild-fixture -------------------------------------------------------------------


def _configure_rebuild_fixture(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--check", action="store_true", help="compare with CHECKSUMS and write nothing"
    )
    parser.add_argument("--fixture-dir", type=Path, default=DEFAULT_FIXTURE_DIR)
    parser.add_argument("--network", type=Path, default=DEFAULT_NETWORK_DIR)
    parser.add_argument("--zone-set", type=Path, default=DEFAULT_ZONE_SET_DIR)


def fixture_request(fixture_dir: Path) -> tuple[bytes, str, str, str]:
    """``(request bytes, demandRevisionId, createdAt, correlationId)`` from the committed files."""
    manifest_raw = _read_file(fixture_dir / "manifest.json", "VALIDATION_ERROR")
    od_raw = _read_file(fixture_dir / "od-inputs.json", "VALIDATION_ERROR")
    manifest = _parse_manifest(
        DemandRevisionManifest, "DemandRevisionManifest", manifest_raw, "VALIDATION_ERROR"
    )
    od = _parse_manifest(DemandOdInputs, "DemandOdInputs", od_raw, "VALIDATION_ERROR")
    od_wire = to_wire(od)
    request = {
        "schemaVersion": od_wire["schemaVersion"],
        "projectId": _project_of(fixture_dir, manifest),
        "networkRevisionId": manifest.network_revision_id,
        "zoneSetRevisionId": manifest.zone_set_revision_id,
        "seed": manifest.seed,
        "trafficInputs": od_wire["trafficInputs"],
        "odMatrix": od_wire["odMatrix"],
        "timeProfile": od_wire["timeProfile"],
    }
    provenance = to_wire(manifest)["provenance"]
    return (
        canonical_json(request).encode("utf-8"),
        manifest.demand_revision_id,
        to_wire(manifest)["createdAt"],
        provenance["correlationId"],
    )


def _project_of(fixture_dir: Path, manifest: Any) -> str:
    """The project of a demand revision is read from its S3 keys (``projects/<id>/demand/...``)."""
    first = manifest.artifacts[0].s3_key
    parts = first.split("/")
    if len(parts) < 2 or parts[0] != "projects":
        raise BuilderError("VALIDATION_ERROR")
    return parts[1]


def _read_checksums(path: Path) -> dict[str, str] | None:
    if not path.is_file():
        return None
    entries: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        checksum, _, name = line.partition("  ")
        if name:
            entries[name] = checksum
    return entries


def _checksums_text(checksums: Mapping[str, str]) -> str:
    return "".join(f"{checksums[name]}  {name}\n" for name in sorted(checksums))


def _run_rebuild_fixture(args: argparse.Namespace, io: IO) -> int:
    fixture_dir: Path = args.fixture_dir
    correlation = UlidIdSource().new_correlation_id()
    try:
        request_bytes, demand_id, created_at, correlation = fixture_request(fixture_dir)
    except BuilderError as err:
        return _emit_error(err, correlation, io)
    scratch = Path(tempfile.mkdtemp())
    try:
        out_dir = scratch / "out"
        code, correlation = local_build(
            request_bytes=request_bytes,
            network_dir=args.network,
            zone_set_dir=args.zone_set,
            out_dir=out_dir,
            demand_revision_id=demand_id,
            created_at=created_at,
            correlation_id=correlation,
            io=io,
        )
        if code != 0:
            return code
        actual = _checksums_of(out_dir)
        if args.check:
            return _check(fixture_dir, actual, io)
        for name in DEMAND_FILES:
            target = fixture_dir / name
            staged = fixture_dir / f".{name}.new"
            staged.write_bytes((out_dir / name).read_bytes())
            staged.replace(target)
        (fixture_dir / CHECKSUMS_FILE).write_text(_checksums_text(actual), encoding="utf-8")
        _emit_json({"rebuilt": sorted(DEMAND_FILES), "checksums": actual}, io.out)
        return 0
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def _check(fixture_dir: Path, actual: Mapping[str, str], io: IO) -> int:
    """Print ``role``, expected and actual checksum for every mismatch; writes nothing."""
    expected = _read_checksums(fixture_dir / CHECKSUMS_FILE)
    mismatches = []
    for name, role in sorted(DEMAND_FILES.items(), key=lambda item: item[1]):
        want = expected.get(name, "<missing>") if expected is not None else "<missing>"
        have = actual.get(name, "<missing>")
        if want != have:
            mismatches.append({"role": role, "file": name, "expected": want, "actual": have})
    for mismatch in mismatches:
        io.out.write(
            f"MISMATCH role={mismatch['role']} file={mismatch['file']} "
            f"expected={mismatch['expected']} actual={mismatch['actual']}\n"
        )
    if not mismatches:
        io.out.write("OK all five checksums match CHECKSUMS\n")
    io.out.flush()
    return 1 if mismatches else 0


register(
    Command(
        "rebuild-fixture",
        "rebuild fixtures/zona-rio/demand/ (or check it against CHECKSUMS)",
        _configure_rebuild_fixture,
        _run_rebuild_fixture,
    )
)

# --- commands: check-routes ----------------------------------------------------------------------


def _configure_check_routes(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--routes", type=Path, required=True, help="route file (.rou.xml)")
    parser.add_argument("--network", type=Path, required=True, help="SUMO network file")


def report_to_wire(report: RoutabilityReport) -> dict[str, Any]:
    return {
        "requestedTrips": report.requested_trips,
        "routedTrips": report.routed_trips,
        "unroutableTrips": report.unroutable_trips,
        "byVehicleClass": {
            name: {
                "requestedTrips": counts.requested_trips,
                "routedTrips": counts.routed_trips,
                "unroutableTrips": counts.unroutable_trips,
            }
            for name, counts in report.by_vehicle_class.items()
        },
        "unroutableTripIds": list(report.unroutable_trip_ids),
    }


def _run_check_routes(args: argparse.Namespace, io: IO) -> int:
    correlation = UlidIdSource().new_correlation_id()
    try:
        route_xml = _read_file(args.routes, "VALIDATION_ERROR")
        report = check_route_file(route_xml, args.network)
    except BuilderError as err:
        return _emit_error(err, correlation, io)
    _emit_json(report_to_wire(report), io.out)
    return 0


register(
    Command(
        "check-routes",
        "print the RoutabilityReport of a route file on a network",
        _configure_check_routes,
        _run_check_routes,
    )
)

# --- commands: add new ones above this line with ``register(Command(...))`` ------------------


# --- main ------------------------------------------------------------------------------------


def _reject_synthetic_flags(argv: Sequence[str], io: IO) -> int | None:
    for arg in argv:
        if arg in REJECTED_FLAGS or any(arg.startswith(f"{flag}=") for flag in REJECTED_FLAGS):
            err = BuilderError(
                "VALIDATION_ERROR", [make_issue("UNDECLARED_PROPERTY", "/synthetic")]
            )
            return _emit_error(err, UlidIdSource().new_correlation_id(), io)
    return None


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="simtj-demand", description="Synthetic demand builder.")
    sub = parser.add_subparsers(dest="command", required=True)
    for command in COMMANDS.values():
        command.configure(sub.add_parser(command.name, help=command.help))
    return parser


def main(argv: Sequence[str] | None = None, io: IO | None = None) -> int:
    args_list = list(sys.argv[1:] if argv is None else argv)
    streams = io or IO(sys.stdout, sys.stderr)
    rejected = _reject_synthetic_flags(args_list, streams)
    if rejected is not None:
        return rejected
    parser = build_parser()
    try:
        args = parser.parse_args(args_list)
        if hasattr(args, "demand_revision_id"):
            _check_identity(args, parser)
    except SystemExit as exit_:  # argparse: 0 for --help, 2 for a usage error
        return int(exit_.code) if isinstance(exit_.code, int) else 2
    return COMMANDS[args.command].run(args, streams)


if __name__ == "__main__":
    sys.exit(main())
