"""Slim display GeoJSON for a citywide transit catalog (DC-47).

``python -m simtj_geoprep.transit_display --import-dir <transit-import> --catalog-dir <catalog>``
reads ``routes.matched.geojson``, ``routes.geojson`` and ``terminals.geojson`` from the import
directory and the catalog's ``terminals.json`` / ``manifest.json``, and writes
``<catalog>/display/{routes,terminals}.geojson`` plus ``display/checksums.json``. Output is
deterministic (sorted keys, fixed rounding). Nothing is uploaded; the data stays out of git.
Colors are not written: the web client picks them.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

COORD_DECIMALS = 6
# Wide Tijuana-area guard; catches swapped [lat, lon] pairs, which are plausible-looking but wrong.
DEFAULT_BBOX = (-117.2, 32.2, -116.0, 32.65)
CATALOG_VERSION_RE = re.compile(r"^transit-catalog-[0-9a-f]{12}$")
ROUTE_FIELDS = ("routeId", "name", "operator", "mode", "fareText", "scheduleText")
TERMINAL_KINDS = ("BASE", "EXCLUDED")
OSM_ATTRIBUTION = "© OpenStreetMap contributors (ODbL-1.0)"


class DisplayError(ValueError):
    """Input data is not usable; the message names the feature, never a path outside the inputs."""


def _round_position(pos: Any, where: str, bbox: Sequence[float]) -> list[float]:
    if not isinstance(pos, Sequence) or isinstance(pos, str) or len(pos) < 2:
        raise DisplayError(f"{where}: position is not [longitude, latitude]")
    lon, lat = pos[0], pos[1]
    for v in (lon, lat):
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
            raise DisplayError(f"{where}: non-finite coordinate")
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        raise DisplayError(f"{where}: coordinate outside WGS84 range")
    if not (bbox[0] <= lon <= bbox[2] and bbox[1] <= lat <= bbox[3]):
        raise DisplayError(f"{where}: coordinate outside the expected area (lon/lat swapped?)")
    return [round(float(lon), COORD_DECIMALS), round(float(lat), COORD_DECIMALS)]


def _walk(coords: Any, depth: int, where: str, bbox: Sequence[float]) -> Any:
    if depth == 0:
        return _round_position(coords, where, bbox)
    if not isinstance(coords, Sequence) or isinstance(coords, str):
        raise DisplayError(f"{where}: malformed coordinates")
    return [_walk(c, depth - 1, where, bbox) for c in coords]


_DEPTH = {"LineString": 1, "MultiLineString": 2, "Polygon": 2, "MultiPolygon": 3, "Point": 0}


def clean_geometry(
    geom: Mapping[str, Any], where: str, bbox: Sequence[float] = DEFAULT_BBOX
) -> dict:
    gtype = geom.get("type")
    if gtype not in _DEPTH:
        raise DisplayError(f"{where}: unsupported geometry type")
    return {
        "type": gtype,
        "coordinates": _walk(geom.get("coordinates"), _DEPTH[gtype], where, bbox),
    }


def _by_id(collection: Mapping[str, Any], key: str) -> dict[str, Mapping[str, Any]]:
    out: dict[str, Mapping[str, Any]] = {}
    for f in collection.get("features", []):
        out[f["properties"][key]] = f
    return out


def build_routes(
    matched: Mapping[str, Any], drawn: Mapping[str, Any], bbox: Sequence[float] = DEFAULT_BBOX
) -> list[dict]:
    drawn_by_id = _by_id(drawn, "routeId")
    features = []
    for f in matched.get("features", []):
        mp = f["properties"]
        rid = mp["routeId"]
        if rid not in drawn_by_id:
            raise DisplayError(f"{rid}: missing from routes.geojson")
        dp = drawn_by_id[rid]["properties"]
        metrics = mp.get("metrics", {})
        props = {k: dp.get(k) for k in ROUTE_FIELDS}
        props["tier"] = metrics.get("tier")
        props["matchedRatio"] = metrics.get("matchedRatio")
        features.append(
            {
                "type": "Feature",
                "properties": props,
                "geometry": clean_geometry(f["geometry"], rid, bbox),
            }
        )
    features.sort(key=lambda x: x["properties"]["routeId"])
    return features


def build_terminals(
    terminals: Mapping[str, Any],
    kinds: Mapping[str, str],
    bbox: Sequence[float] = DEFAULT_BBOX,
) -> list[dict]:
    features = []
    for f in terminals.get("features", []):
        p = f["properties"]
        tid = p["terminalId"]
        kind = kinds.get(tid)
        if kind not in TERMINAL_KINDS:
            raise DisplayError(f"{tid}: kind must be BASE or EXCLUDED")
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "terminalId": tid,
                    "name": p.get("name"),
                    "operator": p.get("operator"),
                    "kind": kind,
                },
                "geometry": clean_geometry(f["geometry"], tid, bbox),
            }
        )
    features.sort(key=lambda x: x["properties"]["terminalId"])
    return features


def collection(
    features: list[dict], catalog_version: str, attribution: str, license_: Mapping
) -> dict:
    return {
        "type": "FeatureCollection",
        "catalogVersion": catalog_version,
        "attribution": attribution,
        "license": dict(license_),
        "features": features,
    }


def serialize(doc: Mapping[str, Any]) -> bytes:
    return (
        json.dumps(doc, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n"
    ).encode()


def _sha256(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def _attribution(drawn: Mapping[str, Any]) -> str:
    sources: list[str] = []
    for f in drawn.get("features", []):
        a = (f.get("properties", {}).get("provenance") or {}).get("attribution")
        if a and a not in sources:
            sources.append(a)
    return "; ".join([*sources, OSM_ATTRIBUTION])


def build(
    import_dir: Path, catalog_dir: Path, bbox: Sequence[float] = DEFAULT_BBOX
) -> dict[str, dict]:
    version = catalog_dir.name
    if not CATALOG_VERSION_RE.match(version):
        raise DisplayError("catalog directory name is not a catalog version")
    load = lambda p: json.loads(p.read_text(encoding="utf-8"))  # noqa: E731
    matched = load(import_dir / "routes.matched.geojson")
    drawn = load(import_dir / "routes.geojson")
    terminals = load(import_dir / "terminals.geojson")
    catalog_terminals = load(catalog_dir / "terminals.json")
    manifest = load(catalog_dir / "manifest.json")
    if manifest.get("catalogVersion") != version:
        raise DisplayError("manifest catalogVersion does not match the catalog directory")
    kinds = {t["terminalId"]: t["kind"] for t in catalog_terminals["terminals"]}
    license_ = manifest.get("license", {})
    attribution = _attribution(drawn)
    out = {
        "routes.geojson": serialize(
            collection(build_routes(matched, drawn, bbox), version, attribution, license_)
        ),
        "terminals.geojson": serialize(
            collection(build_terminals(terminals, kinds, bbox), version, attribution, license_)
        ),
    }
    out_dir = catalog_dir / "display"
    out_dir.mkdir(exist_ok=True)
    files = []
    for name, data in out.items():
        (out_dir / name).write_bytes(data)
        files.append({"name": name, "bytes": len(data), "checksum": _sha256(data)})
    (out_dir / "checksums.json").write_bytes(serialize({"catalogVersion": version, "files": files}))
    return {f["name"]: f for f in files}


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="simtj-transit-display")
    ap.add_argument("--import-dir", type=Path, required=True)
    ap.add_argument("--catalog-dir", type=Path, required=True)
    args = ap.parse_args(argv)
    try:
        files = build(args.import_dir, args.catalog_dir)
    except (DisplayError, OSError, KeyError, json.JSONDecodeError) as exc:
        print(f"error: {exc!r}", file=sys.stderr)
        return 1
    for f in files.values():
        print(f"{f['name']}\t{f['bytes']} bytes\t{f['checksum']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
