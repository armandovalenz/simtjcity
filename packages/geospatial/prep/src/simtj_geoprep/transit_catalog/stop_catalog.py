"""Transit stop catalog (DC-48): SYNTHETIC stops every ``spacingMeters`` along the ORIGINAL line.

    python -m simtj_geoprep.transit_catalog.stop_catalog build \\
        --catalog packages/geospatial/.local/transit-catalog/transit-catalog-<hex> \\
        [--spacing-meters 500] [--out-root packages/geospatial/.local/transit-stop-catalogs]

Offline and deterministic. The same original routes file and spacing always give the same bytes
and the same version ``transit-stops-<12 hex>`` (a content hash). A version directory is never
overwritten: identical content is a no-op, different content under the same version is an error.

Placement, measured along the original line in a metric CRS (EPSG:32611):

* the first stop is at 0 m and the last at the line end (both ``terminal``);
* stops lie every ``spacingMeters`` between them;
* when the final regular stop is closer than ``spacingMeters / 2`` to the line end, it is dropped
  and the line end becomes the last stop, so the last gap is in ``[spacing, 1.5 * spacing)``;
* a line shorter than ``spacingMeters / 2`` gets one stop (it can never form a route).

Every stop is an assumption: the source has no stop list, so the catalog is labeled
``SYNTHETIC_STOPS`` (product.md truthfulness rule 1). The route catalog's license status travels
in the manifest.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from shapely.geometry import LineString
from simtj_contracts import (
    CATALOG_ROUTE_ID_PATTERN,
    CATALOG_STOP_ID_PATTERN,
    MAX_CATALOG_LINE_METERS,
    MAX_STOP_CATALOG_STOPS,
    MAX_STOP_SPACING_METERS,
    MIN_STOP_SPACING_METERS,
    TRANSIT_STOP_CATALOG_VERSION_PATTERN,
    TransitStopCatalogManifest,
    TransitStopCatalogStops,
)

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.projection import Projection
from simtj_geoprep.settings import EPSG_32611_PROJ
from simtj_geoprep.transit_catalog.original import (
    COORD_DECIMALS,
    ORIGINAL_DIR,
    sha256_of,
)
from simtj_geoprep.transit_catalog.original import (
    ROUTES_FILE as ORIGINAL_ROUTES_FILE,
)
from simtj_geoprep.transit_display import serialize

DEFAULT_SPACING_METERS: Final = 500
DEFAULT_OUT_ROOT: Final = Path("packages/geospatial/.local/transit-stop-catalogs")
SCHEMA_VERSION: Final = "1.0.0"
METHOD: Final = "ALONG_ORIGINAL_LINE"
DATA_LABEL: Final = "SYNTHETIC_STOPS"
VERSION_PREFIX: Final = "transit-stops-"
STOPS_FILE: Final = "stops.geojson"
MANIFEST_FILE: Final = "manifest.json"
DISTANCE_DECIMALS: Final = 3
SOURCE_NAME: Final = "Ruta 664 · Transporte Público Tijuana"
STOP_CATALOG_VERSION_CONFLICT: Final = "STOP_CATALOG_VERSION_CONFLICT"
STOP_CATALOG_INVALID: Final = "STOP_CATALOG_INVALID"
_STOP_ID_RE = re.compile(CATALOG_STOP_ID_PATTERN)
_ROUTE_ID_RE = re.compile(CATALOG_ROUTE_ID_PATTERN)
_VERSION_RE = re.compile(TRANSIT_STOP_CATALOG_VERSION_PATTERN)


@dataclass(frozen=True)
class PlacedStop:
    sequence: int
    distance_along_meters: float
    lon: float
    lat: float
    terminal: bool


def stop_distances(length_m: float, spacing_m: float) -> list[float]:
    """Distances along a line of ``length_m`` for the placement rules in the module docstring.
    ``length_m`` is first rounded to ``DISTANCE_DECIMALS`` so the rules see the stored value."""
    length = round(length_m, DISTANCE_DECIMALS)
    if length <= 0 or spacing_m <= 0:
        raise ValueError("length and spacing must be positive")
    count = math.floor(length / spacing_m + 1e-12)
    regular = [float(k) * spacing_m for k in range(count + 1)]  # 0, s, ..., count * s <= length
    if regular[-1] >= length - 1e-9:
        regular[-1] = length  # the line end coincides with a regular stop
        return regular
    if count >= 1 and length - regular[-1] < spacing_m / 2:
        regular.pop()
        return [*regular, length]
    if count == 0 and length < spacing_m / 2:
        return regular  # [0.0]: too short for a second stop
    return [*regular, length]


def stop_id_for(route_id: str, sequence: int) -> str:
    return f"cstop-{route_id}-{sequence:03d}"


def place_route_stops(
    coords_wgs84: Sequence[Sequence[float]], projection: Projection, spacing_m: float
) -> list[PlacedStop]:
    xy = [projection.to_local(float(c[0]), float(c[1])) for c in coords_wgs84]
    line = LineString(xy)
    if line.length > MAX_CATALOG_LINE_METERS:
        raise PrepFailure(STOP_CATALOG_INVALID, "a route line exceeds the catalog line limit")
    if round(line.length, DISTANCE_DECIMALS) <= 0:
        raise PrepFailure(STOP_CATALOG_INVALID, "a route line has no length")
    distances = stop_distances(line.length, spacing_m)
    stops: list[PlacedStop] = []
    for sequence, distance in enumerate(distances):
        point = line.interpolate(distance)
        lon, lat = projection.to_wgs84(point.x, point.y)
        stops.append(
            PlacedStop(
                sequence=sequence,
                distance_along_meters=round(distance, DISTANCE_DECIMALS),
                lon=round(lon, COORD_DECIMALS),
                lat=round(lat, COORD_DECIMALS),
                terminal=sequence in (0, len(distances) - 1),
            )
        )
    return stops


def _content_version(
    route_catalog_version: str,
    original_checksum: str,
    spacing_m: int,
    rows: Sequence[tuple[str, str, int, float, float, float, bool]],
) -> str:
    payload = {
        "method": METHOD,
        "spacingMeters": spacing_m,
        "routeCatalogVersion": route_catalog_version,
        "originalRoutesChecksum": original_checksum,
        "stops": [list(r) for r in rows],
    }
    digest = hashlib.sha256(serialize(payload)).hexdigest()
    return f"{VERSION_PREFIX}{digest[:12]}"


@dataclass(frozen=True)
class StopCatalogDocs:
    version: str
    manifest_bytes: bytes
    stops_bytes: bytes
    stop_count: int
    route_count: int


def build_stop_catalog(
    original_bytes: bytes,
    spacing_m: int = DEFAULT_SPACING_METERS,
    *,
    created_at: str | None = None,
) -> StopCatalogDocs:
    if not MIN_STOP_SPACING_METERS <= spacing_m <= MAX_STOP_SPACING_METERS:
        raise ValueError(
            f"spacing must be between {MIN_STOP_SPACING_METERS} and {MAX_STOP_SPACING_METERS}"
        )
    original = json.loads(original_bytes)
    route_catalog_version = original["catalogVersion"]
    projection = Projection(EPSG_32611_PROJ)
    rows: list[tuple[str, str, int, float, float, float, bool]] = []
    for feature in sorted(original["features"], key=lambda f: f["properties"]["catalogRouteId"]):
        route_id = feature["properties"]["catalogRouteId"]
        if not _ROUTE_ID_RE.match(route_id):
            raise PrepFailure(STOP_CATALOG_INVALID, "a catalogRouteId is invalid")
        for stop in place_route_stops(feature["geometry"]["coordinates"], projection, spacing_m):
            rows.append(
                (
                    stop_id_for(route_id, stop.sequence),
                    route_id,
                    stop.sequence,
                    stop.distance_along_meters,
                    stop.lon,
                    stop.lat,
                    stop.terminal,
                )
            )
    if len(rows) > MAX_STOP_CATALOG_STOPS:
        raise PrepFailure(STOP_CATALOG_INVALID, "the stop catalog exceeds the stop limit")
    original_checksum = sha256_of(original_bytes)
    version = _content_version(route_catalog_version, original_checksum, spacing_m, rows)
    stops_doc = {
        "type": "FeatureCollection",
        "schemaVersion": SCHEMA_VERSION,
        "stopCatalogVersion": version,
        "dataLabel": DATA_LABEL,
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [lon, lat]},
                "properties": {
                    "stopId": stop_id,
                    "routeId": route_id,
                    "sequence": sequence,
                    "distanceAlongMeters": distance,
                    "terminal": terminal,
                },
            }
            for stop_id, route_id, sequence, distance, lon, lat, terminal in rows
        ],
    }
    TransitStopCatalogStops.model_validate(stops_doc)
    stops_bytes = serialize(stops_doc)
    created = created_at or original.get("retrievedAt")
    if not created:
        raise PrepFailure(STOP_CATALOG_INVALID, "no createdAt: the routes file has no retrievedAt")
    manifest_doc = {
        "schemaVersion": SCHEMA_VERSION,
        "stopCatalogVersion": version,
        "routeCatalogVersion": route_catalog_version,
        "spacingMeters": spacing_m,
        "method": METHOD,
        "counts": {"routes": len({r[1] for r in rows}), "stops": len(rows)},
        "files": [
            {"name": STOPS_FILE, "checksum": sha256_of(stops_bytes), "bytes": len(stops_bytes)}
        ],
        "dataLabel": DATA_LABEL,
        "source": {"name": SOURCE_NAME, "attribution": original["attribution"]},
        "license": original["license"],
        "createdAt": created,
    }
    TransitStopCatalogManifest.model_validate(manifest_doc)
    return StopCatalogDocs(
        version=version,
        manifest_bytes=serialize(manifest_doc),
        stops_bytes=stops_bytes,
        stop_count=len(rows),
        route_count=manifest_doc["counts"]["routes"],  # type: ignore[index]
    )


def write_stop_catalog(docs: StopCatalogDocs, out_root: Path) -> tuple[Path, bool]:
    """Write ``<out_root>/<version>/{manifest.json,stops.geojson}`` once. Returns ``(dir,
    created)``; an existing directory must hold identical bytes."""
    directory = out_root / docs.version
    files = {MANIFEST_FILE: docs.manifest_bytes, STOPS_FILE: docs.stops_bytes}
    if directory.exists():
        for name, content in files.items():
            target = directory / name
            if not target.is_file() or target.read_bytes() != content:
                raise PrepFailure(
                    STOP_CATALOG_VERSION_CONFLICT, f"{docs.version} exists with different content"
                )
        return directory, False
    directory.mkdir(parents=True)
    for name, content in files.items():
        (directory / name).write_bytes(content)
    return directory, True


# ---------------------------------------------------------------------------
# Reader (used by the network preparation, which gets the bytes from the blob port)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class CatalogStop:
    stop_id: str
    route_id: str
    sequence: int
    distance_along_meters: float
    lon: float
    lat: float
    terminal: bool


@dataclass(frozen=True)
class StopCatalog:
    version: str
    route_catalog_version: str
    spacing_meters: int
    stops_by_route: Mapping[str, tuple[CatalogStop, ...]]  # ordered by sequence


def read_stop_catalog(
    manifest_bytes: bytes,
    stops_bytes: bytes,
    *,
    expected_version: str | None = None,
    expected_route_catalog_version: str | None = None,
) -> StopCatalog:
    """Parse and verify a stop catalog. Raises ``PrepFailure(STOP_CATALOG_INVALID)`` naming the
    first violated rule (never a path or a payload)."""

    def fail(reason: str) -> PrepFailure:
        return PrepFailure(STOP_CATALOG_INVALID, f"stop catalog: {reason}")

    try:
        manifest = TransitStopCatalogManifest.model_validate_json(manifest_bytes)
        stops = TransitStopCatalogStops.model_validate_json(stops_bytes)
    except ValueError as error:
        raise fail("a document failed contract validation") from error
    version = manifest.stop_catalog_version
    if expected_version is not None and version != expected_version:
        raise fail("manifest version differs from the requested version")
    if stops.stop_catalog_version != version:
        raise fail("stops.geojson version differs from the manifest")
    if (
        expected_route_catalog_version is not None
        and manifest.route_catalog_version != expected_route_catalog_version
    ):
        raise fail("built from a different route catalog version")
    listed = {f.name: f for f in manifest.files}
    entry = listed.get(STOPS_FILE)
    if entry is None or entry.checksum != sha256_of(stops_bytes) or entry.bytes != len(stops_bytes):
        raise fail("stops.geojson does not match its manifest checksum")
    grouped: dict[str, list[CatalogStop]] = {}
    for feature in stops.features:
        p = feature.properties
        lon, lat = feature.geometry.coordinates
        grouped.setdefault(p.route_id, []).append(
            CatalogStop(
                p.stop_id, p.route_id, p.sequence, p.distance_along_meters, lon, lat, p.terminal
            )
        )
    ordered: dict[str, tuple[CatalogStop, ...]] = {}
    total = 0
    for route_id in sorted(grouped):
        route_stops = sorted(grouped[route_id], key=lambda s: s.sequence)
        for index, stop in enumerate(route_stops):
            if stop.sequence != index:
                raise fail("sequence is not 0..n-1 within a route")
            if stop.stop_id != stop_id_for(route_id, stop.sequence):
                raise fail("stopId does not embed its routeId and sequence")
            if index and stop.distance_along_meters <= route_stops[index - 1].distance_along_meters:
                raise fail("distanceAlongMeters does not rise with sequence")
            if stop.terminal != (index in (0, len(route_stops) - 1)):
                raise fail("exactly the first and last stop must be terminal")
        total += len(route_stops)
        ordered[route_id] = tuple(route_stops)
    if manifest.counts.stops != total or manifest.counts.routes != len(ordered):
        raise fail("manifest counts differ from the features")
    return StopCatalog(version, manifest.route_catalog_version, manifest.spacing_meters, ordered)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def _build_command(args: argparse.Namespace) -> int:
    original_path: Path = args.catalog / ORIGINAL_DIR / ORIGINAL_ROUTES_FILE
    docs = build_stop_catalog(
        original_path.read_bytes(), args.spacing_meters, created_at=args.created_at
    )
    path, created = write_stop_catalog(docs, args.out_root)
    size = sum(f.stat().st_size for f in path.iterdir())
    print(
        f"{'created' if created else 'exists (identical)'} {path} "
        f"routes={docs.route_count} stops={docs.stop_count} bytes={size}"
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="transit-stop-catalog")
    sub = parser.add_subparsers(dest="command", required=True)
    b = sub.add_parser("build", help="build an immutable stop catalog version")
    b.add_argument("--catalog", type=Path, required=True, help="route catalog directory")
    b.add_argument("--spacing-meters", type=int, default=DEFAULT_SPACING_METERS)
    b.add_argument("--out-root", type=Path, default=DEFAULT_OUT_ROOT)
    b.add_argument("--created-at", default=None, help="default: the routes file retrievedAt")
    args = parser.parse_args(argv)
    try:
        return _build_command(args)
    except PrepFailure as error:
        print(f"{error.code}: {error}", file=sys.stderr)
        return 4
    except (ValueError, OSError) as error:
        print(f"invalid input: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
