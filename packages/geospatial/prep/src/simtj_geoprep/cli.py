"""``simtj-geoprep build-fixture <outdir>``: steps 3 to 8 of the Network_Preparer on a local
fixture directory, with the fixed fixture IDs and no AWS call (Requirement 19.5).

The command drives ``task.prepare_network`` (so the gates, artifacts and manifest are exactly the
production ones) over small in-memory ports defined here, then writes the stored objects to
``<outdir>``. ``network.net.xml`` is written gzip-compressed as ``network.net.xml.gz``; its
manifest checksum stays the SHA-256 of the uncompressed bytes (10.7). The source extract and the
boundary stay in the fixture directory and are not copied.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import tempfile
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import status
from .boundary import box_from_polygon, buffer_box, canonical_box_bytes
from .errors import GeoValidationError
from .extract import extract_osm
from .settings import LEGACY_NETCONVERT_OPTIONS, ConversionSettings
from .store import ConditionFailed, KeyExists, ParameterNotFound
from .task import (
    DEFAULT_FIXTURE_DIR,
    PrepJob,
    PrepPorts,
    SystemClock,
    prepare_network,
    verify_fixture,
)

FIXTURE_PROJECT_ID = "prj-fixture-zona-rio"
FIXTURE_AREA_ID = "area-fixture-zona-rio"
FIXTURE_NETWORK_REVISION_ID = "net-fixture-zona-rio-v1"
BOUNDARY_FILE = "boundary.geojson"
EXIT_USAGE = 2

# Zona Rio fixture only (approved R-01 tolerance): settings 1.1.0 allows up to 2 % of in-area
# vehicle-permitted edges outside the largest SCC. Measured 9/665 = 0.01353 (one-way Via Rapida
# MEX 2/1D and Av. Independencia cut by the extract clip). The default gate stays 0.0 elsewhere.
#
# The fixture also stays on the pre-1.3.0 conversion (its checksums are pinned): legacy netconvert
# options, no extract clipping or service exclusion, roads drawn as SUMO shapes, no quality gates.
FIXTURE_SETTINGS = ConversionSettings(
    settings_version="1.1.0",
    max_unreachable_edge_share=0.02,
    prune_unreachable_stubs=False,
    prune_margin_islands=False,
    netconvert_options=LEGACY_NETCONVERT_OPTIONS,
    excluded_service_kinds=(),
    clip_ways_to_buffer=False,
    road_gap_bound_meters=None,
    max_extent_ratio=None,
    max_vehicle_components=None,
    max_dead_end_share=None,
    min_name_coverage=None,
    max_service_edge_share=None,
)


class _MemoryBlob:
    """Local in-memory object port. Not AWS; used only to collect the build output."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def get(self, key: str) -> bytes | None:
        return self.objects.get(key)

    def put_immutable(self, key: str, data: bytes, content_type: str) -> None:
        if key in self.objects:
            raise KeyExists(key)
        self.objects[key] = data


class _MemoryDb:
    """Local in-memory item port with the guard semantics of ``guarded_update``."""

    def __init__(self) -> None:
        self.items: dict[tuple[str, str], dict[str, Any]] = {}

    def get_item(self, pk: str, sk: str) -> dict[str, Any] | None:
        item = self.items.get((pk, sk))
        return None if item is None else dict(item)

    def guarded_update(
        self,
        pk: str,
        sk: str,
        *,
        status_in: Sequence[str],
        set_values: Mapping[str, Any],
        remove: Sequence[str] = (),
    ) -> None:
        item = self.items.get((pk, sk))
        if item is None or item.get("status") not in status_in:
            raise ConditionFailed(f"{pk}/{sk}")
        item.update(set_values)
        for name in remove:
            item.pop(name, None)


class _NoParams:
    """No limits parameters: the Limits_Parameter defaults apply."""

    def get(self, name: str) -> str:
        raise ParameterNotFound(name)


class _FixedClock:
    """Real monotonic time for the deadline, a pinned wall clock so output is reproducible."""

    def __init__(self, moment: datetime) -> None:
        self._moment = moment
        self._system = SystemClock()

    def monotonic(self) -> float:
        return self._system.monotonic()

    def now_utc(self) -> datetime:
        return self._moment


def build_fixture(outdir: Path, fixture_dir: Path) -> int:
    """Build the reference network from ``fixture_dir`` into ``outdir``. Returns the exit code."""
    outdir = Path(outdir)
    boundary_path = fixture_dir / BOUNDARY_FILE
    if not boundary_path.is_file():
        print(f"error: {boundary_path} is missing")
        return EXIT_USAGE
    try:
        box = box_from_polygon(json.loads(boundary_path.read_text(encoding="utf-8")))
        _, extract_date = verify_fixture(fixture_dir)
    except (GeoValidationError, ValueError) as error:
        print(f"error: fixture boundary is invalid: {error}")
        return EXIT_USAGE
    except Exception as error:  # PrepFailure from the checksum gate: SOURCE_* code
        print(f"error: {getattr(error, 'code', 'FIXTURE_INVALID')}")
        return EXIT_USAGE

    input_key = (
        f"projects/{FIXTURE_PROJECT_ID}/areas/{FIXTURE_AREA_ID}"
        f"/revisions/{FIXTURE_NETWORK_REVISION_ID}/{BOUNDARY_FILE}"
    )
    blob, db = _MemoryBlob(), _MemoryDb()
    blob.objects[input_key] = canonical_box_bytes(box)
    db.items[status.study_area_key(FIXTURE_PROJECT_ID, FIXTURE_AREA_ID)] = {
        "status": "PENDING",
        "boundaryS3Key": input_key,
        "bboxWgs84": [box.west, box.south, box.east, box.north],
    }
    clock = _FixedClock(datetime.fromisoformat(extract_date).replace(tzinfo=UTC))

    with tempfile.TemporaryDirectory(prefix="simtj-fixture-") as work:
        job = PrepJob(
            project_id=FIXTURE_PROJECT_ID,
            area_id=FIXTURE_AREA_ID,
            correlation_id="build-fixture",
            input_key=input_key,
            fixture_dir=fixture_dir,
            work_dir=Path(work),
        )
        outcome = prepare_network(
            job,
            PrepPorts(blob, db, _NoParams()),
            FIXTURE_SETTINGS,
            clock,
            local=True,
        )
    if outcome.outcome != "READY":
        print(f"error: fixture build did not complete: {outcome.outcome} {outcome.failure_code}")
        return outcome.exit_code or EXIT_USAGE

    outdir.mkdir(parents=True, exist_ok=True)
    prefix = input_key.removesuffix(BOUNDARY_FILE)
    for key, data in sorted(blob.objects.items()):
        name = key.removeprefix(prefix)
        if key == input_key or name == "source.osm.xml":
            continue  # both stay in the fixture directory
        if name == "network.net.xml":
            name, data = "network.net.xml.gz", gzip.compress(data, mtime=0)
        (outdir / name).write_bytes(data)
    print(f"built {FIXTURE_NETWORK_REVISION_ID} into {outdir}")
    return 0


SOURCE_FILE = "source.osm.xml.gz"


def extract_fixture_source(source: Path, outdir: Path, fixture_dir: Path) -> int:
    """Clip a locally downloaded, licensed OSM extract to the Fixture_Boundary plus the buffer
    and write ``<outdir>/source.osm.xml.gz``: no metadata, fixed gzip mtime, deterministic bytes.

    The Fixture_Boundary is read from ``<fixture_dir>/boundary.geojson`` (an Axis_Aligned_Box).
    """
    outdir = Path(outdir)
    boundary_path = fixture_dir / BOUNDARY_FILE
    if not boundary_path.is_file():
        print(f"error: {boundary_path} is missing")
        return EXIT_USAGE
    target = outdir / SOURCE_FILE
    if target.exists():
        print(f"error: {target} already exists; extracts are immutable")
        return EXIT_USAGE
    settings = FIXTURE_SETTINGS
    try:
        box = box_from_polygon(json.loads(boundary_path.read_text(encoding="utf-8")))
        buffered = buffer_box(box, settings.buffer_meters)
        outdir.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="simtj-extract-") as work:
            clipped = Path(work) / "clipped.osm"
            stats = extract_osm(Path(source), clipped, buffered, settings)
            target.write_bytes(gzip.compress(clipped.read_bytes(), mtime=0))
    except (GeoValidationError, ValueError) as error:
        print(f"error: {error}")
        return EXIT_USAGE
    print(
        f"wrote {target}: {stats.node_count} nodes, {stats.way_count} ways, "
        f"{stats.relation_count} relations"
    )
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="simtj-geoprep")
    commands = parser.add_subparsers(dest="command", required=True)
    extract = commands.add_parser(
        "extract-fixture-source", help="clip a licensed OSM extract to the Fixture_Boundary + 300 m"
    )
    extract.add_argument("osm", type=Path, help="local .osm.pbf or .osm file")
    extract.add_argument("outdir", type=Path)
    extract.add_argument(
        "--fixture-dir",
        type=Path,
        default=None,
        help="directory holding boundary.geojson (default: outdir)",
    )
    build = commands.add_parser("build-fixture", help="build the reference network locally")
    build.add_argument("outdir", type=Path)
    build.add_argument(
        "--fixture-dir",
        type=Path,
        default=None,
        help="directory with boundary.geojson, source.osm.xml.gz, ATTRIBUTION.md, SHA256SUMS "
        "(default: $SIMTJ_FIXTURE_DIR or the image path)",
    )
    args = parser.parse_args(argv)
    if args.command == "extract-fixture-source":
        return extract_fixture_source(args.osm, args.outdir, args.fixture_dir or args.outdir)
    fixture_dir = args.fixture_dir or Path(os.environ.get("SIMTJ_FIXTURE_DIR", DEFAULT_FIXTURE_DIR))
    return build_fixture(args.outdir, fixture_dir)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
