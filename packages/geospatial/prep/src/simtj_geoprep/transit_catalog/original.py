"""Original (hand-drawn) route lines of a transit catalog (DC-48).

``original/routes.geojson`` holds the 85 Ruta 664 lines with their ORIGINAL coordinates (rounded
to 7 decimals, about 1 cm), not the OSM-matched geometry. The stop catalog (``stop_catalog.py``)
and the network preparation read it.

The file sits beside ``display/`` under the catalog version directory and, like ``display/``, is
not one of the files the catalog version hash covers (``routes.json``, ``sources.json``,
``terminals.json``): it is derived from the same drawn source the version was built from, so it
does not change the version. Its own checksum is recorded in ``original/checksums.json``.
Existing files are never overwritten: identical bytes are a no-op, different bytes are an error.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Final

from simtj_contracts import CATALOG_ROUTE_ID_PATTERN

from simtj_geoprep.transit_display import DEFAULT_BBOX, DisplayError, serialize

COORD_DECIMALS: Final = 7
ORIGINAL_DIR: Final = "original"
ROUTES_FILE: Final = "routes.geojson"
CHECKSUMS_FILE: Final = "checksums.json"
ROUTE_PROPERTIES: Final = ("catalogRouteId", "name", "operator", "mode", "fareText", "scheduleText")
ORIENTATIONS: Final = ("as_drawn", "reversed")
_VERSION_RE = re.compile(r"^transit-catalog-[0-9a-f]{12}$")
_ID_RE = re.compile(CATALOG_ROUTE_ID_PATTERN)


def sha256_of(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def round_line(coords: Any, where: str, bbox: Sequence[float] = DEFAULT_BBOX) -> list[list[float]]:
    """Round to 7 decimals, check WGS84 ``[lon, lat]`` inside the Tijuana guard box, and drop
    consecutive duplicates that rounding creates. At least 2 distinct positions remain."""
    if not isinstance(coords, Sequence) or isinstance(coords, str):
        raise DisplayError(f"{where}: malformed coordinates")
    out: list[list[float]] = []
    for pos in coords:
        if not isinstance(pos, Sequence) or isinstance(pos, str) or len(pos) < 2:
            raise DisplayError(f"{where}: position is not [longitude, latitude]")
        lon, lat = pos[0], pos[1]
        for v in (lon, lat):
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                raise DisplayError(f"{where}: non-finite coordinate")
        if not (bbox[0] <= lon <= bbox[2] and bbox[1] <= lat <= bbox[3]):
            raise DisplayError(f"{where}: coordinate outside the expected area (lon/lat swapped?)")
        point = [round(float(lon), COORD_DECIMALS), round(float(lat), COORD_DECIMALS)]
        if not out or out[-1] != point:
            out.append(point)
    if len(out) < 2:
        raise DisplayError(f"{where}: fewer than 2 distinct positions")
    return out


def build_original_routes(
    drawn: Mapping[str, Any],
    catalog_manifest: Mapping[str, Any],
    catalog_routes: Mapping[str, Any],
    bbox: Sequence[float] = DEFAULT_BBOX,
) -> dict[str, Any]:
    """The ``original/routes.geojson`` document. ``drawn`` is the import ``routes.geojson``,
    ``catalog_routes`` the catalog ``routes.json``; both must list the same routes."""
    version = catalog_manifest.get("catalogVersion")
    if not isinstance(version, str) or not _VERSION_RE.match(version):
        raise DisplayError("catalog manifest has no valid catalogVersion")
    orientation = {
        r["catalogRouteId"]: r.get("orientation", "as_drawn") for r in catalog_routes["routes"]
    }
    features: list[dict[str, Any]] = []
    attributions: list[str] = []
    notes: list[str] = []
    retrieved: list[str] = []
    seen: set[str] = set()
    for f in drawn.get("features", []):
        p = f["properties"]
        rid = p["routeId"]
        if not _ID_RE.match(rid):
            raise DisplayError(f"{rid}: not a valid catalogRouteId")
        if rid in seen:
            raise DisplayError(f"{rid}: duplicate route")
        seen.add(rid)
        if f["geometry"].get("type") != "LineString":
            raise DisplayError(f"{rid}: geometry is not a LineString")
        if rid not in orientation:
            raise DisplayError(f"{rid}: not in the catalog routes.json")
        if orientation[rid] not in ORIENTATIONS:
            raise DisplayError(f"{rid}: unknown orientation")
        prov = p.get("provenance") or {}
        for value, bucket in ((prov.get("attribution"), attributions), (prov.get("note"), notes)):
            if value and value not in bucket:
                bucket.append(value)
        if prov.get("retrievedAt"):
            retrieved.append(prov["retrievedAt"])
        props = {"catalogRouteId": rid}
        for key in ("name", "operator", "mode", "fareText", "scheduleText"):
            props[key] = p.get(key)
        props["orientation"] = orientation[rid]
        features.append(
            {
                "type": "Feature",
                "properties": props,
                "geometry": {
                    "type": "LineString",
                    "coordinates": round_line(f["geometry"]["coordinates"], rid, bbox),
                },
            }
        )
    missing = set(orientation) - seen
    if missing:
        raise DisplayError(f"{len(missing)} catalog routes are missing from the drawn routes")
    features.sort(key=lambda x: x["properties"]["catalogRouteId"])
    attribution = "; ".join(attributions)
    if notes:
        attribution += " | " + "; ".join(notes)
    return {
        "type": "FeatureCollection",
        "catalogVersion": version,
        "attribution": attribution,
        "license": dict(catalog_manifest.get("license", {})),
        "retrievedAt": max(retrieved) if retrieved else None,
        "features": features,
    }


def write_original(catalog_dir: Path, import_dir: Path) -> dict[str, Any]:
    """Write ``<catalog>/original/{routes.geojson,checksums.json}``; never overwrite."""
    load = lambda p: json.loads(p.read_text(encoding="utf-8"))  # noqa: E731
    manifest = load(catalog_dir / "manifest.json")
    if manifest.get("catalogVersion") != catalog_dir.name:
        raise DisplayError("manifest catalogVersion does not match the catalog directory")
    doc = build_original_routes(
        load(import_dir / "routes.geojson"), manifest, load(catalog_dir / "routes.json")
    )
    data = serialize(doc)
    entry = {"name": ROUTES_FILE, "bytes": len(data), "checksum": sha256_of(data)}
    checks = serialize({"catalogVersion": catalog_dir.name, "files": [entry]})
    out = catalog_dir / ORIGINAL_DIR
    created = False
    out.mkdir(exist_ok=True)
    for name, content in ((ROUTES_FILE, data), (CHECKSUMS_FILE, checks)):
        target = out / name
        if target.exists():
            if target.read_bytes() != content:
                raise DisplayError(f"{target.name} exists with different content; not overwritten")
        else:
            target.write_bytes(content)
            created = True
    return {**entry, "created": created, "routes": len(doc["features"])}
