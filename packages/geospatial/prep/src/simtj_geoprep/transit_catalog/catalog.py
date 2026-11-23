"""The transit catalog: build, write once, load and verify.

A catalog route is keyed by its OSM way-id sequence, never by SUMO edge IDs, because SUMO IDs are
scoped to one network revision. A catalog version is content addressed
(``transit-catalog-<12 hex>``), so a version directory is never rewritten: writing the same
content again is a no-op and a mismatch is an error.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

from simtj_contracts.canonical_json import canonical_json

from simtj_geoprep.errors import PrepFailure

CATALOG_SCHEMA_VERSION: Final = "1.0.0"
CATALOG_KIND: Final = "TRANSIT_CATALOG"
VERSION_PREFIX: Final = "transit-catalog-"
VERSION_HEX_LENGTH: Final = 12
ROUTES_FILE: Final = "routes.json"
SOURCES_FILE: Final = "sources.json"
MANIFEST_FILE: Final = "manifest.json"
TERMINALS_FILE: Final = "terminals.json"
TERMINALS_SCHEMA_VERSION: Final = "1.1.0"
SUPPORTED_SCHEMA_VERSIONS: Final = (CATALOG_SCHEMA_VERSION, TERMINALS_SCHEMA_VERSION)
MODES: Final = ("bus", "share_taxi")
TIERS: Final = ("good", "review", "failed")
DIRECTIONS: Final = ("forward", "backward")

_NOTES: Final = (
    "Routes are hand-drawn lines map matched to OSM roads; direction of travel is inferred, "
    "not published by the operator.",
    "Headway, stops and vehicle counts are not in the source data.",
    "Schedule and fare strings are the publisher's raw text, not parsed or verified.",
    "The drawn map has no stated license and may be outdated (publisher last updated ~2021); "
    "the matched geometry is also an ODbL derived database. Do not commit or redistribute.",
)


@dataclass(frozen=True)
class CatalogWay:
    way_id: int
    direction: str
    length_m: float


@dataclass(frozen=True)
class CatalogChain:
    from_drawn_m: float
    to_drawn_m: float
    ways: tuple[CatalogWay, ...]


@dataclass(frozen=True)
class CatalogRoute:
    route_id: str
    name: str | None
    ref: str | None
    operator: str | None
    mode: str
    tier: str
    chains: tuple[CatalogChain, ...]
    gaps: tuple[Mapping[str, Any], ...] = ()
    fare_text: str | None = None
    schedule_text: str | None = None
    destinations_text: str | None = None
    description: str | None = None
    orientation: str | None = None
    return_trip_matched: bool | None = None
    metrics: Mapping[str, Any] | None = None


@dataclass(frozen=True)
class Catalog:
    version: str
    directory: Path
    manifest: Mapping[str, Any]
    routes: tuple[CatalogRoute, ...]
    # terminals.json (schema 1.1.0 and later); None for a 1.0.0 catalog
    terminals: Mapping[str, Any] | None = None


def sha256_of(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def _fail(code: str, message: str) -> PrepFailure:
    return PrepFailure(code, message)


def _json_bytes(value: Any) -> bytes:
    return canonical_json(value).encode("utf-8")


# --- build ---------------------------------------------------------------------------------


def _route_doc(feature: Mapping[str, Any], extra: Mapping[str, Any]) -> dict[str, Any]:
    props = feature.get("properties")
    if not isinstance(props, Mapping):
        raise _fail("CATALOG_INPUT_INVALID", "a matched route has no properties")
    route_id = props.get("routeId")
    if not isinstance(route_id, str) or not route_id:
        raise _fail("CATALOG_INPUT_INVALID", "a matched route has no routeId")
    mode = props.get("mode")
    if mode not in MODES:
        raise _fail("CATALOG_INPUT_INVALID", f"route {route_id}: unsupported mode {mode!r}")
    metrics = props.get("metrics")
    if not isinstance(metrics, Mapping) or metrics.get("tier") not in TIERS:
        raise _fail("CATALOG_INPUT_INVALID", f"route {route_id}: missing metrics.tier")
    chains_in = props.get("chains")
    if not isinstance(chains_in, list):
        raise _fail("CATALOG_INPUT_INVALID", f"route {route_id}: missing chains")
    chains: list[dict[str, Any]] = []
    for chain in chains_in:
        ways = []
        for way in chain.get("ways", []):
            if (
                not isinstance(way.get("wayId"), int)
                or isinstance(way.get("wayId"), bool)
                or way.get("direction") not in DIRECTIONS
            ):
                raise _fail("CATALOG_INPUT_INVALID", f"route {route_id}: malformed way entry")
            ways.append(
                {
                    "contraflowExempt": bool(way.get("contraflowExempt", False)),
                    "direction": way["direction"],
                    "lengthM": float(way.get("lengthM", 0.0)),
                    "wayId": way["wayId"],
                }
            )
        chains.append(
            {
                "fromDrawnM": float(chain.get("fromDrawnM", 0.0)),
                "toDrawnM": float(chain.get("toDrawnM", 0.0)),
                "ways": ways,
            }
        )
    return {
        "catalogRouteId": route_id,
        "chains": chains,
        "description": extra.get("description"),
        "destinationsText": extra.get("destinationsText"),
        "fareText": extra.get("fareText"),
        "gaps": list(props.get("gaps") or []),
        "metrics": dict(metrics),
        "mode": mode,
        "name": props.get("name"),
        "operator": props.get("operator"),
        "orientation": props.get("orientation"),
        "ref": props.get("ref"),
        "returnTripMatched": props.get("returnTripMatched"),
        "scheduleText": extra.get("scheduleText"),
        "tier": metrics["tier"],
    }


@dataclass(frozen=True)
class CatalogDocs:
    routes_bytes: bytes
    sources_bytes: bytes
    manifest_bytes: bytes
    version: str
    terminals_bytes: bytes | None = None


def build_catalog_docs(
    matched: Mapping[str, Any],
    drawn: Mapping[str, Any] | None,
    osm_meta: Mapping[str, Any],
    match_report: Mapping[str, Any] | None,
    *,
    matched_sha256: str,
    drawn_sha256: str | None,
    generator_version: str,
) -> CatalogDocs:
    """Pure: parsed inputs in, the three catalog files and the version out. Deterministic."""
    features = matched.get("features")
    if not isinstance(features, list) or not features:
        raise _fail("CATALOG_INPUT_INVALID", "the matched routes file has no features")
    drawn_by_id: dict[str, Mapping[str, Any]] = {}
    for feature in (drawn or {}).get("features", []):
        pid = feature.get("properties", {}).get("routeId")
        if isinstance(pid, str):
            drawn_by_id[pid] = feature["properties"]
    docs: list[dict[str, Any]] = []
    first_prov: Mapping[str, Any] | None = None
    for feature in features:
        props = feature.get("properties", {})
        extra = drawn_by_id.get(props.get("routeId"), {})
        docs.append(_route_doc(feature, extra))
        first_prov = first_prov or props.get("provenance")
    ids = [d["catalogRouteId"] for d in docs]
    if len(set(ids)) != len(ids):
        raise _fail("CATALOG_INPUT_INVALID", "duplicate routeId in the matched routes file")
    docs.sort(key=lambda d: d["catalogRouteId"])
    routes_bytes = _json_bytes({"routes": docs, "schemaVersion": CATALOG_SCHEMA_VERSION})

    drawn_prov = (first_prov or {}).get("drawnRoute", {})
    road_prov = (first_prov or {}).get("roadNetwork", {})
    sources = {
        "drawnRoutes": {
            **{k: v for k, v in drawn_prov.items()},
            "inputFiles": {
                "routes.matched.geojson": matched_sha256,
                **({"routes.geojson": drawn_sha256} if drawn_sha256 else {}),
            },
            "kmlFileChecksum": None,
            "kmlFileChecksumNote": "the original KML file is not retained by the importer",
        },
        "roadNetwork": {
            "attribution": osm_meta.get("attribution"),
            "bbox": osm_meta.get("bbox"),
            "license": osm_meta.get("license"),
            "provider": osm_meta.get("source"),
            "retrievedAt": osm_meta.get("retrievedAt"),
            "sha256": [f.get("sha256") for f in osm_meta.get("files", [])],
            "highwayClasses": osm_meta.get("highwayClasses"),
            "metricCrs": road_prov.get("metricCrs"),
        },
        "matching": {
            "parameters": (match_report or {}).get("params"),
            "qualityThresholds": (match_report or {}).get("qualityThresholds"),
            "derivation": (first_prov or {}).get("derivation"),
        },
    }
    sources_bytes = _json_bytes(sources)

    files = [
        {"bytes": len(routes_bytes), "checksum": sha256_of(routes_bytes), "name": ROUTES_FILE},
        {"bytes": len(sources_bytes), "checksum": sha256_of(sources_bytes), "name": SOURCES_FILE},
    ]
    content_sha = hashlib.sha256(
        _json_bytes({"files": files, "schemaVersion": CATALOG_SCHEMA_VERSION})
    ).hexdigest()
    version = VERSION_PREFIX + content_sha[:VERSION_HEX_LENGTH]
    by_mode: dict[str, int] = {}
    by_tier: dict[str, int] = {}
    way_count = 0
    for d in docs:
        by_mode[d["mode"]] = by_mode.get(d["mode"], 0) + 1
        by_tier[d["tier"]] = by_tier.get(d["tier"], 0) + 1
        way_count += sum(len(c["ways"]) for c in d["chains"])
    manifest = {
        "assumptions": list(_NOTES),
        "catalogVersion": version,
        "contentSha256": "sha256:" + content_sha,
        "counts": {
            "byMode": dict(sorted(by_mode.items())),
            "byTier": dict(sorted(by_tier.items())),
            "routes": len(docs),
            "ways": way_count,
        },
        "files": files,
        "generator": {"name": "simtj_geoprep.transit_catalog", "version": generator_version},
        "kind": CATALOG_KIND,
        "license": {
            "drawnRoutes": "not stated by publisher",
            "osmDerived": "ODbL-1.0",
            "redistribution": "NOT_CLEARED",
        },
        "schemaVersion": CATALOG_SCHEMA_VERSION,
        "tierPolicy": "all tiers are kept as-is; the tier is recorded per route",
    }
    return CatalogDocs(routes_bytes, sources_bytes, _json_bytes(manifest), version)


# --- write once ----------------------------------------------------------------------------


def write_catalog(docs: CatalogDocs, root: Path) -> tuple[Path, bool]:
    """Write ``root/<version>/``. Returns ``(directory, created)``.

    An existing version directory is never modified: identical content gives ``created=False``,
    anything else raises ``CATALOG_VERSION_CONFLICT``.
    """
    final = root / docs.version
    wanted = {
        ROUTES_FILE: docs.routes_bytes,
        SOURCES_FILE: docs.sources_bytes,
        MANIFEST_FILE: docs.manifest_bytes,
    }
    if docs.terminals_bytes is not None:
        wanted[TERMINALS_FILE] = docs.terminals_bytes
    if final.exists():
        for name, data in wanted.items():
            path = final / name
            if not path.is_file() or path.read_bytes() != data:
                raise _fail(
                    "CATALOG_VERSION_CONFLICT",
                    f"{docs.version} already exists with different content; it is not rewritten",
                )
        return final, False
    root.mkdir(parents=True, exist_ok=True)
    staging = root / f".{docs.version}.tmp-{os.getpid()}"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir()
    try:
        for name, data in wanted.items():
            (staging / name).write_bytes(data)
        os.rename(staging, final)
    except OSError as exc:
        shutil.rmtree(staging, ignore_errors=True)
        if final.exists():  # lost a race to an identical writer
            return write_catalog(docs, root)
        raise _fail("CATALOG_WRITE_FAILED", f"could not write {docs.version}") from exc
    return final, True


# --- load ----------------------------------------------------------------------------------


def _chain(raw: Mapping[str, Any]) -> CatalogChain:
    return CatalogChain(
        from_drawn_m=float(raw["fromDrawnM"]),
        to_drawn_m=float(raw["toDrawnM"]),
        ways=tuple(
            CatalogWay(int(w["wayId"]), str(w["direction"]), float(w["lengthM"]))
            for w in raw["ways"]
        ),
    )


def load_catalog(directory: Path) -> Catalog:
    """Read a catalog directory, verifying the schema version and every recorded checksum."""
    try:
        manifest = json.loads((directory / MANIFEST_FILE).read_bytes())
    except (OSError, ValueError) as exc:
        raise _fail("CATALOG_INVALID", "the catalog manifest is missing or not JSON") from exc
    if manifest.get("kind") != CATALOG_KIND or manifest.get("schemaVersion") not in (
        SUPPORTED_SCHEMA_VERSIONS
    ):
        raise _fail("CATALOG_UNSUPPORTED_SCHEMA", "unsupported catalog kind or schemaVersion")
    for entry in manifest.get("files", []):
        path = directory / entry["name"]
        if not path.is_file() or sha256_of(path.read_bytes()) != entry["checksum"]:
            raise _fail("CATALOG_CHECKSUM_MISMATCH", f"{entry['name']} does not match its checksum")
    if directory.name != manifest.get("catalogVersion"):
        raise _fail("CATALOG_INVALID", "the directory name is not the catalog version")
    try:
        doc = json.loads((directory / ROUTES_FILE).read_bytes())
        routes = tuple(_route(r) for r in doc["routes"])
    except (KeyError, TypeError, ValueError) as exc:
        raise _fail("CATALOG_INVALID", "routes.json is malformed") from exc
    terminals = None
    if any(e["name"] == TERMINALS_FILE for e in manifest.get("files", [])):
        try:
            terminals = json.loads((directory / TERMINALS_FILE).read_bytes())
        except ValueError as exc:
            raise _fail("CATALOG_INVALID", "terminals.json is malformed") from exc
    return Catalog(manifest["catalogVersion"], directory, manifest, routes, terminals)


def _route(raw: Mapping[str, Any]) -> CatalogRoute:
    return CatalogRoute(
        route_id=raw["catalogRouteId"],
        name=raw.get("name"),
        ref=raw.get("ref"),
        operator=raw.get("operator"),
        mode=raw["mode"],
        tier=raw["tier"],
        chains=tuple(_chain(c) for c in raw["chains"]),
        gaps=tuple(raw.get("gaps") or ()),
        fare_text=raw.get("fareText"),
        schedule_text=raw.get("scheduleText"),
        destinations_text=raw.get("destinationsText"),
        description=raw.get("description"),
        orientation=raw.get("orientation"),
        return_trip_matched=raw.get("returnTripMatched"),
        metrics=raw.get("metrics"),
    )


def catalog_files(manifest: Mapping[str, Any]) -> Sequence[Mapping[str, Any]]:
    return manifest["files"]
