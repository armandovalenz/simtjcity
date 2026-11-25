"""Catalog level terminals: which map terminals ("Sitio" / "Base" polygons) sit on which route.

The input terminals come from the Ruta 664 map (the same source as the drawn routes). A terminal
is a *base stop* of a route when its polygon is within ``radius_m`` of the route's matched OSM
ways. Everything here is network independent: a terminal is positioned on an OSM way (way id plus
offset in travel direction), never on a SUMO edge.

The association builds a NEW catalog version (schema 1.1.0): the routes and sources of the parent
catalog are carried over byte for byte, ``terminals.json`` is added, and the version hash changes.
The parent version directory is never touched.

Not a stop list from an operator: the polygons are hand-drawn and may be outdated. No claim is made
that a vehicle of a route actually stops at an associated terminal.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import nearest_points
from simtj_contracts.canonical_json import canonical_json

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.transit_catalog.catalog import (
    CATALOG_KIND,
    ROUTES_FILE,
    SOURCES_FILE,
    TERMINALS_FILE,
    TERMINALS_SCHEMA_VERSION,
    VERSION_HEX_LENGTH,
    VERSION_PREFIX,
    Catalog,
    CatalogDocs,
    sha256_of,
    write_catalog,
)

DEFAULT_RADIUS_M: Final = 150.0
DEFAULT_CROSS_OPERATOR_RADIUS_M: Final = 50.0
MAX_HITS: Final = 12
DEFAULT_METRIC_CRS: Final = "EPSG:32611"
TERMINAL_KINDS: Final = ("BASE", "EXCLUDED")

_STOP_NAME = re.compile(r"^(sitio|base)\b", re.IGNORECASE)
_ADMIN_NAME = re.compile(
    r"oficina|direcci[oó]n|s\.\s*a\.|s\.\s*de\s*r\.\s*l|c[oó]rporativ|ayuntamiento|gobierno",
    re.IGNORECASE,
)
_ADMIN_DESCRIPTION = re.compile(r"oficina", re.IGNORECASE)
_TERMINAL_SUFFIX = re.compile(r"-(\d+-\d+)$")


@dataclass(frozen=True)
class AssociationParams:
    radius_m: float = DEFAULT_RADIUS_M
    # A terminal of ANOTHER operator folder is allowed when within this (tighter) distance and is
    # always flagged ``crossOperator``. Same-operator terminals use ``radius_m``. Downtown has many
    # operators' terminals within 150 m of any route, so reusing ``radius_m`` would give a route
    # a dozen "always stop" bases.
    cross_operator_radius_m: float | None = DEFAULT_CROSS_OPERATOR_RADIUS_M

    def validate(self) -> AssociationParams:
        if not self.radius_m > 0:
            raise ValueError("radius_m must be > 0")
        if self.cross_operator_radius_m is not None and not self.cross_operator_radius_m > 0:
            raise ValueError("cross_operator_radius_m must be > 0")
        return self

    @property
    def cross_radius(self) -> float:
        return (
            self.radius_m if self.cross_operator_radius_m is None else self.cross_operator_radius_m
        )


def normalize_name(name: str | None) -> str:
    """NFKC, no-break spaces to spaces, collapsed whitespace."""
    text = unicodedata.normalize("NFKC", name or "").replace("\xa0", " ")
    return re.sub(r"\s+", " ", text).strip()


def classify_terminal(name: str | None, description: str | None) -> tuple[str, str | None]:
    """``("BASE", None)`` for a stop-like terminal, else ``("EXCLUDED", reason)``."""
    clean = normalize_name(name)
    if _ADMIN_NAME.search(clean) or _ADMIN_DESCRIPTION.search(description or ""):
        return "EXCLUDED", "ADMIN_OFFICE"
    if not _STOP_NAME.match(clean):
        return "EXCLUDED", "NOT_A_STOP_NAME"
    return "BASE", None


def short_terminal_id(terminal_id: str) -> str:
    """``kml-<map>-0-12`` -> ``t0-12``; anything else is used unchanged."""
    m = _TERMINAL_SUFFIX.search(terminal_id)
    return f"t{m.group(1)}" if m else terminal_id


def _polygon_ring(feature: Mapping[str, Any]) -> list[tuple[float, float]]:
    geom = feature.get("geometry") or {}
    if geom.get("type") != "Polygon":
        raise PrepFailure("TERMINALS_INPUT_INVALID", "a terminal is not a Polygon")
    ring = geom["coordinates"][0]
    out: list[tuple[float, float]] = []
    for pos in ring:
        lon, lat = float(pos[0]), float(pos[1])
        if not (-180 <= lon <= 180 and -90 <= lat <= 90) or lon != lon or lat != lat:
            raise PrepFailure("TERMINALS_INPUT_INVALID", "terminal coordinate out of range")
        out.append((lon, lat))
    if len(out) < 4 or out[0] != out[-1]:
        raise PrepFailure("TERMINALS_INPUT_INVALID", "terminal ring is not closed")
    return out


@dataclass(frozen=True)
class Terminal:
    terminal_id: str
    name: str
    operator: str | None
    description: str | None
    destinations_text: str | None
    centroid: tuple[float, float]  # lon, lat
    ring: tuple[tuple[float, float], ...]
    kind: str
    exclusion_reason: str | None


def read_terminals(geojson: Mapping[str, Any]) -> list[Terminal]:
    features = geojson.get("features")
    if not isinstance(features, list):
        raise PrepFailure("TERMINALS_INPUT_INVALID", "terminals file has no features")
    out: list[Terminal] = []
    seen: set[str] = set()
    for feature in features:
        props = feature.get("properties") or {}
        tid = props.get("terminalId")
        if not isinstance(tid, str) or not tid or tid in seen:
            raise PrepFailure("TERMINALS_INPUT_INVALID", "terminalId missing or duplicated")
        seen.add(tid)
        ring = _polygon_ring(feature)
        centroid = props.get("centroid")
        if not (isinstance(centroid, list) and len(centroid) == 2):
            poly = Polygon(ring)
            centroid = [poly.centroid.x, poly.centroid.y]
        description = props.get("description")
        kind, reason = classify_terminal(props.get("name"), description)
        destinations = None
        if isinstance(description, str):
            m = re.search(r"destinos?\s*:\s*(.+)", description, re.IGNORECASE | re.DOTALL)
            destinations = normalize_name(m.group(1)) if m else None
        out.append(
            Terminal(
                terminal_id=tid,
                name=normalize_name(props.get("name")),
                operator=props.get("operator"),
                description=normalize_name(description) or None,
                destinations_text=destinations,
                centroid=(float(centroid[0]), float(centroid[1])),
                ring=tuple(ring),
                kind=kind,
                exclusion_reason=reason,
            )
        )
    out.sort(key=lambda t: t.terminal_id)
    return out


# --- way geometry ---------------------------------------------------------------------------


def way_polylines(
    osm_roads: Mapping[str, Any], wanted: set[int]
) -> dict[int, list[tuple[float, float]]]:
    """``wayId -> [(lon, lat), ...]`` in OSM node order for the wanted ways."""
    out: dict[int, list[tuple[float, float]]] = {}
    for element in osm_roads.get("elements", []):
        if element.get("type") != "way" or element.get("id") not in wanted:
            continue
        geometry = element.get("geometry")
        if not geometry or len(geometry) < 2:
            continue
        out[element["id"]] = [(float(p["lon"]), float(p["lat"])) for p in geometry]
    return out


def _metric(crs: str):  # noqa: ANN202 - shapely transform callable
    transformer = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    return lambda geom: shapely.transform(geom, transformer.transform, interleaved=False)


def associate(
    catalog: Catalog,
    terminals: Sequence[Terminal],
    ways: Mapping[int, list[tuple[float, float]]],
    params: AssociationParams,
    metric_crs: str = DEFAULT_METRIC_CRS,
) -> dict[str, Any]:
    """Pure: the ``terminals.json`` document body for ``catalog``. Deterministic."""
    params.validate()
    project = _metric(metric_crs)
    kept = [t for t in terminals if t.kind == "BASE"]
    polygons = {t.terminal_id: project(Polygon(t.ring)) for t in kept}
    reach = max(params.radius_m, params.cross_radius)

    routes_doc: list[dict[str, Any]] = []
    used: dict[str, list[str]] = {}
    for route in catalog.routes:
        cumulative = 0.0
        hits: dict[str, list[dict[str, Any]]] = {}
        for ci, chain in enumerate(route.chains):
            for wi, way in enumerate(chain.ways):
                raw = ways.get(way.way_id)
                start = cumulative
                cumulative += way.length_m
                if raw is None:
                    continue
                pts = raw if way.direction == "forward" else raw[::-1]
                line = project(LineString(pts))
                for t in kept:
                    poly = polygons[t.terminal_id]
                    d = poly.distance(line)
                    if d > reach:
                        continue
                    same = t.operator == route.operator
                    if d > (params.radius_m if same else params.cross_radius):
                        continue
                    on_line, _on_poly = nearest_points(line, poly)
                    offset = float(line.project(on_line))
                    hits.setdefault(t.terminal_id, []).append(
                        {
                            "alongRouteM": round(start + min(offset, way.length_m), 3),
                            "chainIndex": ci,
                            "crossOperator": not same,
                            "direction": way.direction,
                            "distanceM": round(float(d), 3),
                            "offsetM": round(offset, 3),
                            "sameOperator": same,
                            "terminalId": t.terminal_id,
                            "wayId": way.way_id,
                            "wayIndex": wi,
                        }
                    )
        # Network independent: keep every way within reach (closest first, capped), because the
        # closest way may lie outside a given network revision. The head of the list is the
        # primary association; apply picks the closest hit that maps onto a kept piece.
        best: dict[str, dict[str, Any]] = {}
        for tid, found in hits.items():
            found.sort(key=lambda h: (h["distanceM"], h["chainIndex"], h["wayIndex"]))
            top = dict(found[0])
            top["hits"] = [
                {
                    k: h[k]
                    for k in (
                        "direction",
                        "distanceM",
                        "offsetM",
                        "wayId",
                        "wayIndex",
                        "chainIndex",
                    )
                }
                for h in found[:MAX_HITS]
            ]
            best[tid] = top
        assoc = sorted(
            best.values(),
            key=lambda a: (a["chainIndex"], a["wayIndex"], a["offsetM"], a["terminalId"]),
        )
        for a in assoc:
            used.setdefault(a["terminalId"], []).append(route.route_id)
        routes_doc.append(
            {
                "catalogRouteId": route.route_id,
                "hasTerminals": bool(assoc),
                "terminals": assoc,
            }
        )

    def _terminal_doc(t: Terminal) -> dict[str, Any]:
        p = Point(t.centroid)
        return {
            "centroid": [round(p.x, 7), round(p.y, 7)],
            "destinationsText": t.destinations_text,
            "exclusionReason": t.exclusion_reason,
            "kind": t.kind,
            "name": t.name,
            "operator": t.operator,
            "routeIds": sorted(set(used.get(t.terminal_id, []))),
            "shortId": short_terminal_id(t.terminal_id),
            "terminalId": t.terminal_id,
        }

    return {
        "kind": "TRANSIT_TERMINALS",
        "params": {
            "crossOperatorRadiusM": params.cross_radius,
            "metricCrs": metric_crs,
            "radiusM": params.radius_m,
        },
        "routes": routes_doc,
        "schemaVersion": TERMINALS_SCHEMA_VERSION,
        "terminals": [_terminal_doc(t) for t in terminals],
        "unusedBaseTerminalIds": sorted(t.terminal_id for t in kept if t.terminal_id not in used),
    }


def _json_bytes(value: Any) -> bytes:
    return canonical_json(value).encode("utf-8")


def build_terminal_catalog_docs(
    parent: Catalog,
    parent_sources: bytes,
    terminals_doc: Mapping[str, Any],
    *,
    terminals_input_sha256: str,
    osm_roads_sha256: str,
    generator_version: str,
) -> CatalogDocs:
    """The 1.1.0 child of ``parent``: same routes bytes, extended sources, plus terminals."""
    routes_bytes = (parent.directory / ROUTES_FILE).read_bytes()
    sources = json.loads(parent_sources)
    sources["terminals"] = {
        "attribution": (
            "Ruta 664 (https://ruta664.wordpress.com/), mapa 'Transporte Público Tijuana'"
        ),
        "inputFiles": {
            "terminals.geojson": terminals_input_sha256,
            "osm-roads.raw-0.json": osm_roads_sha256,
        },
        "license": "not stated by publisher; published publicly by Ruta 664",
        "note": "hand-drawn polygons, may be outdated; not an operator stop list",
    }
    sources_bytes = _json_bytes(sources)
    terminals_bytes = _json_bytes(terminals_doc)
    files = [
        {"bytes": len(routes_bytes), "checksum": sha256_of(routes_bytes), "name": ROUTES_FILE},
        {"bytes": len(sources_bytes), "checksum": sha256_of(sources_bytes), "name": SOURCES_FILE},
        {
            "bytes": len(terminals_bytes),
            "checksum": sha256_of(terminals_bytes),
            "name": TERMINALS_FILE,
        },
    ]
    content_sha = hashlib.sha256(
        _json_bytes({"files": files, "schemaVersion": TERMINALS_SCHEMA_VERSION})
    ).hexdigest()
    version = VERSION_PREFIX + content_sha[:VERSION_HEX_LENGTH]
    base_terminals = [t for t in terminals_doc["terminals"] if t["kind"] == "BASE"]
    with_terminals = [r for r in terminals_doc["routes"] if r["hasTerminals"]]
    manifest = dict(parent.manifest)
    manifest.update(
        {
            "assumptions": [
                *parent.manifest.get("assumptions", []),
                "Terminals are hand-drawn map polygons associated to routes by distance; they "
                "are not an operator stop list.",
            ],
            "catalogVersion": version,
            "contentSha256": "sha256:" + content_sha,
            "files": files,
            "kind": CATALOG_KIND,
            "parentCatalogVersion": parent.version,
            "schemaVersion": TERMINALS_SCHEMA_VERSION,
            "terminalCounts": {
                "base": len(base_terminals),
                "excluded": len(terminals_doc["terminals"]) - len(base_terminals),
                "routesWithTerminals": len(with_terminals),
                "routesWithoutTerminals": len(terminals_doc["routes"]) - len(with_terminals),
                "unusedBase": len(terminals_doc["unusedBaseTerminalIds"]),
            },
        }
    )
    manifest["generator"] = {"name": "simtj_geoprep.transit_catalog", "version": generator_version}
    return CatalogDocs(routes_bytes, sources_bytes, _json_bytes(manifest), version, terminals_bytes)


def write_terminal_catalog(docs: CatalogDocs, root: Path) -> tuple[Path, bool]:
    return write_catalog(docs, root)


def associate_from_files(
    parent: Catalog,
    input_dir: Path,
    params: AssociationParams,
    generator_version: str,
) -> CatalogDocs:
    terminals_raw = (input_dir / "terminals.geojson").read_bytes()
    roads_path = input_dir / "osm-roads.raw-0.json"
    roads_raw = roads_path.read_bytes()
    terminals = read_terminals(json.loads(terminals_raw))
    wanted = {w.way_id for r in parent.routes for c in r.chains for w in c.ways}
    ways = way_polylines(json.loads(roads_raw), wanted)
    sources_bytes = (parent.directory / SOURCES_FILE).read_bytes()
    crs = (json.loads(sources_bytes).get("roadNetwork") or {}).get(
        "metricCrs"
    ) or DEFAULT_METRIC_CRS
    doc = associate(parent, terminals, ways, params, crs)
    doc["missingWayGeometry"] = sorted(wanted - set(ways))
    return build_terminal_catalog_docs(
        parent,
        sources_bytes,
        doc,
        terminals_input_sha256=sha256_of(terminals_raw),
        osm_roads_sha256=sha256_of(roads_raw),
        generator_version=generator_version,
    )


__all__ = [
    "AssociationParams",
    "Terminal",
    "associate",
    "associate_from_files",
    "classify_terminal",
    "normalize_name",
    "read_terminals",
    "short_terminal_id",
    "way_polylines",
]
