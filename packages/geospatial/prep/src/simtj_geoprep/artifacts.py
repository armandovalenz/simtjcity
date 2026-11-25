"""Network revision artifacts built from a netconvert network (Requirements 2.5, 10.1 to 10.11).

Every document is built from ONE ID set: the non-internal edges (``function`` empty) and the
non-internal junctions of a ``sumolib`` ``Net`` loaded with ``withInternal=True`` and
``withPrograms=True``. Property 10 relies on that. SUMO x/y never leaves this module: every
position goes through the recorded ``Projection``. Documents are serialized as RFC 8785
canonical JSON plus ``\\n`` so equal inputs give equal bytes and checksums.
"""

from __future__ import annotations

import hashlib
import math
import re
import xml.etree.ElementTree as ET
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import sumolib
from pydantic import BaseModel, ValidationError
from pyproj import Geod
from shapely.geometry import LineString
from shapely.geometry import box as shapely_box
from simtj_contracts import (
    IdMapping,
    network_boundary_key,
    network_conversion_settings_key,
    network_feature_index_key,
    network_geometry_key,
    network_id_index_key,
    network_id_mapping_key,
    network_net_xml_key,
    network_roads_key,
    network_sidewalks_key,
    network_source_osm_key,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import parse_contract

from .boundary import BoxExtent
from .errors import PrepFailure
from .net_model import NORMAL_FUNCTION, PASSENGER_CLASS
from .projection import Projection
from .roads_model import RoadsFeatureCollection
from .settings import ConversionSettings
from .transit import BaseTransitRoute

MANIFEST_INVALID = "MANIFEST_INVALID"
SCHEMA_VERSION = "1.0.0"
# Written only when a transit catalog was injected (DC-48); without one every document keeps 1.0.0
# and its bytes do not change.
CATALOG_SCHEMA_VERSION = "1.1.0"
MANIFEST_SCHEMA_VERSION = "1.1.0"  # 1.1.0 adds the optional ``sidewalks`` role (DC-46)
CELL_SIZE_METERS = 50  # largest lookup tolerance (design, Feature_Index)
COORDINATE_DECIMALS = 7  # about 1 cm
OSM_LICENSE = "ODbL-1.0"
OSM_PROVIDER = "OpenStreetMap"
OSM_ATTRIBUTION = "\u00a9 OpenStreetMap contributors"
ARTIFACT_ROLES = (
    "boundary",
    "sourceOsm",
    "roads",
    "network",
    "conversionSettings",
    "idMapping",
    "networkIdIndex",
    "featureIndex",
    "networkGeometry",
)
# Written only when a sidewalks build produced features; a manifest without it means "no sidewalk
# data" and a reader falls back (DC-46).
OPTIONAL_ARTIFACT_ROLES = ("sidewalks",)
_GEOD = Geod(ellps="WGS84")
_DIGITS = re.compile(r"^[0-9]+$")
_STOP_ELEMENTS = frozenset({"busStop", "trainStop", "containerStop", "chargingStation"})

Position = tuple[float, float]


# ---------------------------------------------------------------------------
# Bytes and checksums
# ---------------------------------------------------------------------------
def document_bytes(document: Any) -> bytes:
    """RFC 8785 canonical JSON of ``document`` plus a trailing newline."""
    return (canonical_json(document) + "\n").encode("utf-8")


def sha256_checksum(data: bytes) -> str:
    """``sha256:<64 hex>`` of the (uncompressed) bytes."""
    return "sha256:" + hashlib.sha256(data).hexdigest()


def read_net(net_file: Path) -> Any:
    """Load a network the way every builder here expects it."""
    return sumolib.net.readNet(str(net_file), withInternal=True, withPrograms=True)


def _validate_model(model: type[BaseModel], document: dict[str, Any], name: str) -> None:
    try:
        model.model_validate(document)
    except ValidationError as error:
        raise PrepFailure(MANIFEST_INVALID, f"{name} failed validation") from error


def _validate_contract(name: str, document: dict[str, Any]) -> None:
    result = parse_contract(name, document)
    if not result.ok:
        raise PrepFailure(MANIFEST_INVALID, f"{name} failed validation")


# ---------------------------------------------------------------------------
# The one ID set
# ---------------------------------------------------------------------------
def _normal_edges(net: Any) -> list[Any]:
    edges = [e for e in net.getEdges(withInternal=True) if e.getFunction() == NORMAL_FUNCTION]
    return sorted(edges, key=lambda e: e.getID())


def _real_junctions(net: Any) -> list[Any]:
    return sorted((n for n in net.getNodes() if n.getType() != "internal"), key=lambda n: n.getID())


def _lane_orig_ids(edge: Any) -> list[str]:
    """``origId`` is a ``<param>`` inside each edge's ``<lane>`` (--output.original-names)."""
    tokens: list[str] = []
    for lane in edge.getLanes():
        value = lane.getParam("origId")
        if value:
            for token in str(value).split():
                if token not in tokens:
                    tokens.append(token)
    return tokens


def _int_prefix(token: str) -> int | None:
    head = token.split("#", 1)[0]
    return int(head) if _DIGITS.match(head) else None


def _edge_mapping(edge: Any) -> dict[str, Any]:
    edge_id = edge.getID()
    way_ids = sorted({w for t in _lane_orig_ids(edge) if (w := _int_prefix(t)) is not None})
    base = edge_id[1:] if edge_id.startswith("-") else edge_id
    if _DIGITS.match(base) and int(base) in way_ids:
        # Same way, direction prefix only, no split suffix.
        return {"edgeId": edge_id, "provenance": "INHERITED", "osmWayIds": way_ids}
    lowered = edge_id.lower()
    if "ramp" in lowered:
        # Checked before the '#' rule: ramp-added edges look like '40#1-AddedOnRampEdge'.
        reason = "RAMP_GUESS"
    elif "#" in edge_id:
        reason = "EDGE_SPLIT"
    elif "cluster" in lowered or "joined" in lowered:
        reason = "JOINED_CLUSTER"
    else:
        reason = "OTHER_NETCONVERT"
    return {"edgeId": edge_id, "provenance": "GENERATED", "reason": reason, "osmWayIds": way_ids}


def _junction_mapping(node: Any) -> dict[str, Any]:
    junction_id = node.getID()
    if _DIGITS.match(junction_id):
        return {
            "junctionId": junction_id,
            "provenance": "INHERITED",
            "osmNodeIds": [int(junction_id)],
        }
    lowered = junction_id.lower()
    if "ramp" in lowered:
        # Ramp-added junctions are named after a WAY ('40#1-AddedOnRampNode'); that digit token
        # is a way id and must never be emitted as an OSM node id. No node id is derivable from
        # the id alone, so the list is empty (the contract allows it).
        return {
            "junctionId": junction_id,
            "provenance": "GENERATED",
            "reason": "RAMP_GUESS",
            "osmNodeIds": [],
        }
    node_ids = sorted({int(p) for p in re.split(r"[_#]", junction_id) if _DIGITS.match(p)})
    if lowered.startswith("cluster"):
        reason = "JOINED_CLUSTER"
    elif lowered.startswith("joined"):
        reason = "TLS_JOIN"
    else:
        reason = "OTHER_NETCONVERT"
    return {
        "junctionId": junction_id,
        "provenance": "GENERATED",
        "reason": reason,
        "osmNodeIds": node_ids,
    }


# ---------------------------------------------------------------------------
# Transit stops (--ptstop-output)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class PtStop:
    stop_id: str
    lane_id: str
    edge_id: str
    start_pos: float
    end_pos: float
    # DC-48: set on a stop that comes from the transit stop catalog (its ``stop_id`` is then the
    # catalog stop id). ``start_pos == end_pos`` is the snapped lane offset.
    stop_catalog_version: str | None = None


def read_pt_stops(stops_file: Path | None, edge_ids: Iterable[str]) -> tuple[PtStop, ...]:
    """Stops from ``--ptstop-output``, sorted by ID. A stop on a lane whose edge is not in
    ``edge_ids`` (internal or removed) is dropped so every stop resolves in this revision."""
    if stops_file is None or not stops_file.is_file():
        return ()
    known = set(edge_ids)
    stops: dict[str, PtStop] = {}
    try:
        root = ET.parse(stops_file).getroot()
    except ET.ParseError as error:
        raise PrepFailure(MANIFEST_INVALID, "stop output could not be parsed") from error
    for element in root.iter():
        if element.tag not in _STOP_ELEMENTS:
            continue
        stop_id, lane_id = element.get("id"), element.get("lane")
        if not stop_id or not lane_id or "_" not in lane_id:
            continue
        edge_id = lane_id.rsplit("_", 1)[0]
        if edge_id not in known or stop_id in stops:
            continue
        try:
            start = float(element.get("startPos", "0"))
            end = float(element.get("endPos", str(start)))
        except ValueError:
            continue
        stops[stop_id] = PtStop(stop_id, lane_id, edge_id, start, end)
    return tuple(stops[k] for k in sorted(stops))


def _stop_position(net: Any, stop: PtStop, projection: Projection) -> Position:
    lane = net.getLane(stop.lane_id)
    offset = max(0.0, min((stop.start_pos + stop.end_pos) / 2.0, lane.getLength()))
    x, y = sumolib.geomhelper.positionAtShapeOffset(lane.getShape(), offset)[:2]
    return _round_pos(projection.to_wgs84(x, y))


# ---------------------------------------------------------------------------
# Builders
# ---------------------------------------------------------------------------
def _stop_mapping(stop: PtStop) -> dict[str, Any]:
    if stop.stop_catalog_version is not None:
        # DC-48: a catalog stop has no OSM origin; its origin is the stop catalog entry.
        return {
            "stopId": stop.stop_id,
            "osmRefs": [],
            "catalogRef": {
                "stopCatalogVersion": stop.stop_catalog_version,
                "stopId": stop.stop_id,
            },
        }
    return {
        "stopId": stop.stop_id,
        "osmRefs": (
            [{"type": "node", "id": int(stop.stop_id)}] if _DIGITS.match(stop.stop_id) else []
        ),
    }


def build_id_mapping(
    net: Any,
    network_revision_id: str,
    stops: Sequence[PtStop] = (),
    *,
    schema_version: str = SCHEMA_VERSION,
) -> dict[str, Any]:
    """``IdMapping`` document: INHERITED / GENERATED provenance for edges and junctions and
    ``transitStops`` from ``--ptstop-output``.

    Assumption: netconvert names a stop after the OSM element it came from and does not record
    whether that is a node or a way; a numeric stop ID is recorded as a ``node`` reference.
    """
    if schema_version == SCHEMA_VERSION and any(s.stop_catalog_version for s in stops):
        # A reader built for 1.0.x rejects ``catalogRef`` (DC-48): never write it at 1.0.0.
        raise PrepFailure(MANIFEST_INVALID, "catalog stops need IdMapping schema 1.1.0")
    document = {
        "schemaVersion": schema_version,
        "networkRevisionId": network_revision_id,
        "edges": [_edge_mapping(e) for e in _normal_edges(net)],
        "junctions": [_junction_mapping(n) for n in _real_junctions(net)],
        "transitStops": [_stop_mapping(s) for s in sorted(stops, key=lambda s: s.stop_id)],
    }
    _validate_contract("IdMapping", document)
    return document


def id_mapping_for_transit(document: Mapping[str, Any]) -> IdMapping:
    """Parse an ``IdMapping`` document into the contract model the deriver reads."""
    return IdMapping.model_validate(document)


def _signalized(node: Any) -> bool:
    return node.getTLSID() is not None


def build_network_id_index(
    net: Any,
    network_revision_id: str,
    stops: Sequence[PtStop] = (),
    transit_routes: Sequence[BaseTransitRoute] = (),
) -> dict[str, Any]:
    """``NetworkIdIndex`` (a contract) from the one ID set; validated with ``parse_contract``."""
    junctions = _real_junctions(net)
    document = {
        "schemaVersion": SCHEMA_VERSION,
        "networkRevisionId": network_revision_id,
        "edgeIds": [e.getID() for e in _normal_edges(net)],
        "junctionIds": [n.getID() for n in junctions],
        "signalizedJunctionIds": [
            {
                "junctionId": n.getID(),
                # Same phase IDs roads.geojson publishes, from the junction's tlLogic program.
                "phaseIds": [p["phaseId"] for p in _signal_phases(net, n) or []],
            }
            for n in junctions
            if _signalized(n)
        ],
        "transitStopIds": sorted(s.stop_id for s in stops),
        "transitRouteIds": sorted(r.route_id for r in transit_routes),
    }
    _validate_contract("NetworkIdIndex", document)
    return document


def _round_pos(pos: tuple[float, float]) -> Position:
    return (round(pos[0], COORDINATE_DECIMALS), round(pos[1], COORDINATE_DECIMALS))


def extend_to_junctions(
    shape: Sequence[tuple[float, float]],
    from_xy: tuple[float, float],
    to_xy: tuple[float, float],
    bound_meters: float | None,
) -> list[tuple[float, float]]:
    """Projected ``shape`` with the from/to junction centre added at its ends.
    SUMO cuts an edge shape back to the junction polygon, so a drawn edge stops short of the
    junction (median 5 m, max 40 m on the dev network). A junction centre is added only when it
    is at most ``bound_meters`` from the shape end, so no line jumps across the map; vertices in
    between are untouched. ``None`` returns the shape unchanged.
    """
    points = [(float(x), float(y)) for x, y in shape]
    if bound_meters is None or not points:
        return points
    if 0.0 < math.dist(points[0], from_xy) <= bound_meters:
        points.insert(0, (float(from_xy[0]), float(from_xy[1])))
    if 0.0 < math.dist(points[-1], to_xy) <= bound_meters:
        points.append((float(to_xy[0]), float(to_xy[1])))
    return points


def _edge_coordinates(
    edge: Any, projection: Projection, gap_bound_meters: float | None = None
) -> list[Position]:
    shape = [(x, y) for x, y, *_ in edge.getShape()]
    if gap_bound_meters is not None:
        shape = extend_to_junctions(
            shape,
            tuple(edge.getFromNode().getCoord()[:2]),  # type: ignore[arg-type]
            tuple(edge.getToNode().getCoord()[:2]),  # type: ignore[arg-type]
            gap_bound_meters,
        )
    coords = [_round_pos(projection.to_wgs84(x, y)) for x, y in shape]
    if len(coords) < 2:  # a degenerate shape still needs two positions
        coords = [coords[0], coords[0]] if coords else []
    return coords


def _signal_phases(net: Any, node: Any) -> list[dict[str, Any]] | None:
    tls_id = node.getTLSID()
    if tls_id is None:
        return None
    programs = {t.getID(): t for t in net.getTrafficLights()}.get(tls_id)
    if programs is None or not programs.getPrograms():
        return None
    program = programs.getPrograms()[sorted(programs.getPrograms())[0]]
    phases = [
        {"phaseId": f"phase-{i}", "durationSeconds": float(p.duration)}
        for i, p in enumerate(program.getPhases())
        if p.duration > 0
    ]
    return phases or None


def build_roads(
    net: Any,
    *,
    network_revision_id: str,
    projection: Projection,
    study_box: BoxExtent,
    stops: Sequence[PtStop] = (),
    transit_routes: Sequence[BaseTransitRoute] = (),
    gap_bound_meters: float | None = None,
    schema_version: str = SCHEMA_VERSION,
) -> dict[str, Any]:
    """``roads.geojson``: WGS84 ``[lon, lat]`` features through ``Projection``.
    With ``gap_bound_meters`` each edge polyline is extended to its junction centres
    (``extend_to_junctions``), so adjacent edges share the junction coordinate exactly.

    ``inStudyArea`` is true when the edge polyline intersects the Sub_Portion box, so buffer
    edges are false (2.5). Validated with ``roads_model`` (GP-25).
    """
    box_geom = shapely_box(study_box.west, study_box.south, study_box.east, study_box.north)
    features: list[dict[str, Any]] = []
    for edge in _normal_edges(net):
        coords = _edge_coordinates(edge, projection, gap_bound_meters)
        lanes = edge.getLanes()
        properties: dict[str, Any] = {
            "kind": "edge",
            "fromJunctionId": edge.getFromNode().getID(),
            "toJunctionId": edge.getToNode().getID(),
            "laneCount": len(lanes),
            "allowsVehicles": any(lane.allows(PASSENGER_CLASS) for lane in lanes),
            "allowsBus": any(lane.allows("bus") for lane in lanes),
            "inStudyArea": bool(LineString(coords).intersects(box_geom)),
            "speedMps": float(edge.getSpeed()),
        }
        name = edge.getName()
        if name:
            properties["name"] = name[:120]
        features.append(
            {
                "type": "Feature",
                "id": edge.getID(),
                "geometry": {"type": "LineString", "coordinates": [list(c) for c in coords]},
                "properties": properties,
            }
        )
    for node in _real_junctions(net):
        x, y = node.getCoord()[:2]
        junction_props: dict[str, Any] = {"kind": "junction", "signalized": _signalized(node)}
        phases = _signal_phases(net, node)
        if phases is not None:
            junction_props["signalPhases"] = phases
        features.append(
            {
                "type": "Feature",
                "id": node.getID(),
                "geometry": {
                    "type": "Point",
                    "coordinates": list(_round_pos(projection.to_wgs84(x, y))),
                },
                "properties": junction_props,
            }
        )
    for stop in sorted(stops, key=lambda s: s.stop_id):
        features.append(
            {
                "type": "Feature",
                "id": stop.stop_id,
                "geometry": {
                    "type": "Point",
                    "coordinates": list(_stop_position(net, stop, projection)),
                },
                "properties": {"kind": "stop", "edgeId": stop.edge_id},
            }
        )
    document: dict[str, Any] = {
        "type": "FeatureCollection",
        "schemaVersion": schema_version,
        "networkRevisionId": network_revision_id,
        "transitRoutes": [
            {
                "routeId": r.route_id,
                **({"name": r.name} if r.name is not None else {}),
                "stopIds": list(r.stop_ids),
                "headwayMinutes": r.headway_minutes,
            }
            for r in sorted(transit_routes, key=lambda r: r.route_id)
        ],
        "features": features,
    }
    _validate_model(RoadsFeatureCollection, document, "RoadsFeatureCollection")
    return document


def _grid_for(bbox: tuple[float, float, float, float]) -> dict[str, Any]:
    west, south, east, north = bbox
    mid_lat = (south + north) / 2.0
    _, _, lat_m = _GEOD.inv(west, mid_lat - 0.5, west, mid_lat + 0.5)
    _, _, lon_m = _GEOD.inv(west - 0.5, mid_lat, west + 0.5, mid_lat)
    cell_lat = CELL_SIZE_METERS / lat_m
    cell_lon = CELL_SIZE_METERS / lon_m
    return {
        "originLon": west,
        "originLat": south,
        "cellLonDeg": cell_lon,
        "cellLatDeg": cell_lat,
        "cols": max(1, math.ceil((east - west) / cell_lon)),
        "rows": max(1, math.ceil((north - south) / cell_lat)),
        "cellSizeMeters": CELL_SIZE_METERS,
    }


def _cell_range(
    grid: Mapping[str, Any], bbox: tuple[float, float, float, float]
) -> tuple[int, int, int, int]:
    """Inclusive, clamped ``(colMin, colMax, rowMin, rowMax)``; same arithmetic as ``cellRange``
    in ``@simtj/geospatial``."""
    min_lon, min_lat, max_lon, max_lat = bbox

    def clamp(value: float, origin: float, size: float, count: int) -> int:
        return max(0, min(count - 1, math.floor((value - origin) / size)))

    return (
        clamp(min_lon, grid["originLon"], grid["cellLonDeg"], grid["cols"]),
        clamp(max_lon, grid["originLon"], grid["cellLonDeg"], grid["cols"]),
        clamp(min_lat, grid["originLat"], grid["cellLatDeg"], grid["rows"]),
        clamp(max_lat, grid["originLat"], grid["cellLatDeg"], grid["rows"]),
    )


def build_feature_index(
    net: Any,
    *,
    network_revision_id: str,
    projection: Projection,
    bbox_wgs84: tuple[float, float, float, float],
    gap_bound_meters: float | None = None,
) -> dict[str, Any]:
    """``feature-index.json``: 50 m grid; an edge is listed in every cell its segment bounding
    boxes overlap (one box per consecutive vertex pair, not one for the whole polyline)."""
    grid = _grid_for(bbox_wgs84)
    edges: list[dict[str, Any]] = []
    cells: dict[tuple[int, int], tuple[set[int], set[int]]] = {}
    for index, edge in enumerate(_normal_edges(net)):
        coords = _edge_coordinates(edge, projection, gap_bound_meters)
        lons, lats = [c[0] for c in coords], [c[1] for c in coords]
        edges.append(
            {
                "edgeId": edge.getID(),
                "allowsVehicles": any(lane.allows(PASSENGER_CLASS) for lane in edge.getLanes()),
                "bbox": [min(lons), min(lats), max(lons), max(lats)],
                "coordinates": [list(c) for c in coords],
            }
        )
        for (lon_a, lat_a), (lon_b, lat_b) in zip(coords, coords[1:], strict=False):
            c0, c1, r0, r1 = _cell_range(
                grid, (min(lon_a, lon_b), min(lat_a, lat_b), max(lon_a, lon_b), max(lat_a, lat_b))
            )
            for col in range(c0, c1 + 1):
                for row in range(r0, r1 + 1):
                    cells.setdefault((col, row), (set(), set()))[0].add(index)
    junctions: list[dict[str, Any]] = []
    for index, node in enumerate(_real_junctions(net)):
        x, y = node.getCoord()[:2]
        lon, lat = _round_pos(projection.to_wgs84(x, y))
        junctions.append({"junctionId": node.getID(), "position": [lon, lat]})
        c0, _, r0, _ = _cell_range(grid, (lon, lat, lon, lat))
        cells.setdefault((c0, r0), (set(), set()))[1].add(index)
    document = {
        "schemaVersion": SCHEMA_VERSION,
        "networkRevisionId": network_revision_id,
        "bboxWgs84": list(bbox_wgs84),
        "grid": grid,
        "edges": edges,
        "junctions": junctions,
        "cells": [
            {"col": col, "row": row, "edges": sorted(e), "junctions": sorted(j)}
            for (col, row), (e, j) in sorted(cells.items(), key=lambda kv: (kv[0][1], kv[0][0]))
        ],
    }
    _validate_contract("FeatureIndex", document)
    return document


def artifact_keys(project_id: str, area_id: str, network_revision_id: str) -> dict[str, str]:
    """S3 key of every role (``sidewalks`` is optional), from the contracts Key_Builder only."""
    ids = {"project_id": project_id, "area_id": area_id, "network_revision_id": network_revision_id}
    return {
        "boundary": network_boundary_key(**ids),
        "sourceOsm": network_source_osm_key(**ids),
        "roads": network_roads_key(**ids),
        "network": network_net_xml_key(**ids),
        "conversionSettings": network_conversion_settings_key(**ids),
        "idMapping": network_id_mapping_key(**ids),
        "networkIdIndex": network_id_index_key(**ids),
        "featureIndex": network_feature_index_key(**ids),
        "networkGeometry": network_geometry_key(**ids),
        "sidewalks": network_sidewalks_key(**ids),
    }


def build_manifest(
    *,
    project_id: str,
    area_id: str,
    network_revision_id: str,
    artifact_bytes: Mapping[str, bytes],
    bbox_wgs84: tuple[float, float, float, float],
    settings: ConversionSettings,
    netconvert_version: str,
    created_at: str,
    extract_date: str,
    edge_count: int,
    junction_count: int,
    provider: str = OSM_PROVIDER,
    quality: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """``NetworkRevisionManifest``: one ``artifacts`` entry per role with the ``sha256:`` of the
    uncompressed bytes. The manifest does not list itself; it is written last. ``bbox_wgs84`` is
    the buffered extraction box. Validated with ``parse_contract``."""
    missing = [r for r in ARTIFACT_ROLES if r not in artifact_bytes]
    if missing:
        raise PrepFailure(MANIFEST_INVALID, f"manifest artifacts missing: {', '.join(missing)}")
    keys = artifact_keys(project_id, area_id, network_revision_id)
    roles = [*ARTIFACT_ROLES, *(r for r in OPTIONAL_ARTIFACT_ROLES if r in artifact_bytes)]
    document = {
        "schemaVersion": MANIFEST_SCHEMA_VERSION,
        "projectId": project_id,
        "areaId": area_id,
        "networkRevisionId": network_revision_id,
        "createdAt": created_at,
        "bboxWgs84": list(bbox_wgs84),
        "bufferMeters": settings.buffer_meters,
        "projection": settings.projection,
        "netconvertVersion": netconvert_version,
        "edgeCount": edge_count,
        "junctionCount": junction_count,
        "extractionOptions": {
            "highwayTypes": list(settings.highway_types),
            "includeTransit": settings.include_transit,
        },
        "source": {
            "provider": provider,
            "extractDate": extract_date,
            "license": OSM_LICENSE,
            "attribution": OSM_ATTRIBUTION,
        },
        "idMappingS3Key": keys["idMapping"],
        "idMappingChecksum": sha256_checksum(artifact_bytes["idMapping"]),
        "artifacts": [
            {
                "role": role,
                "s3Key": keys[role],
                "bytes": len(artifact_bytes[role]),
                "checksum": sha256_checksum(artifact_bytes[role]),
            }
            for role in roles
        ],
    }
    if quality is not None:
        document["quality"] = dict(quality)
    _validate_contract("NetworkRevisionManifest", document)
    return document
