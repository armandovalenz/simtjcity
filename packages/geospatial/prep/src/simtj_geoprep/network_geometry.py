"""``network-geometry.json``: the network the way SUMO understands it (contracts DC-41).

Built from the FINAL ``network.net.xml`` (the bytes recorded in the manifest), so lanes,
internal-lane connection shapes and junction polygons match the network that is simulated.
Lane attributes are read from the XML itself and not from ``sumolib``: ``getPermissions()``
returns deprecated vClass aliases, and ``sumolib`` hides the "width absent" case. ``sumolib`` is
used only for the junction's traffic-light ID, the same source ``roads.geojson`` uses.

SUMO x/y never leaves this module: every position goes through the recorded ``Projection`` and is
rounded to 7 decimals (``COORDINATE_DECIMALS``). Output is built in a fixed order (sorted by ID)
so equal inputs give equal bytes.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from simtj_contracts import NetworkGeometry

from .artifacts import (
    COORDINATE_DECIMALS,
    SCHEMA_VERSION,
    _validate_model,
    sha256_checksum,
)
from .errors import PrepFailure
from .projection import Projection

MANIFEST_INVALID = "MANIFEST_INVALID"
DEFAULT_LANE_WIDTH_METERS = 3.2  # SUMO's default lane width when the attribute is absent
# The 33 canonical SUMO vClasses (contracts SUMO_VEHICLE_CLASSES), in SUMO's order.
CANONICAL_VCLASSES: tuple[str, ...] = (
    "private",
    "emergency",
    "authority",
    "army",
    "vip",
    "passenger",
    "hov",
    "taxi",
    "bus",
    "coach",
    "delivery",
    "truck",
    "trailer",
    "tram",
    "rail_urban",
    "rail",
    "rail_electric",
    "rail_fast",
    "motorcycle",
    "moped",
    "bicycle",
    "pedestrian",
    "evehicle",
    "ship",
    "container",
    "cable_car",
    "subway",
    "aircraft",
    "wheelchair",
    "scooter",
    "drone",
    "custom1",
    "custom2",
)
DIRECTIONS = frozenset("slrtLR")
STATES = frozenset("Mm=swZ-OoGgruYy")


@dataclass(frozen=True)
class GeometryBuild:
    document: dict[str, Any]
    skipped_connections: (
        int  # connections left out (no via lane, or a direction/state outside the contract)
    )


def resolve_allow(allow: str | None, disallow: str | None) -> list[str]:
    """Canonical vClasses a lane permits, from its ``allow`` / ``disallow`` attributes.

    Neither attribute: every class is allowed. ``allow``: exactly those. ``disallow``: every class
    but those. A token that is not a canonical vClass is an error, never silently dropped (dropping
    from ``disallow`` would widen the permissions)."""
    known = set(CANONICAL_VCLASSES)

    def tokens(value: str) -> set[str]:
        found = set(value.split())
        unknown = found - known
        if unknown:
            raise PrepFailure(MANIFEST_INVALID, "net.xml lane uses a non-canonical vehicle class")
        return found

    if allow is not None and allow.strip():
        listed = tokens(allow)
        return [c for c in CANONICAL_VCLASSES if c in listed]
    if allow is not None:  # allow="" : a closed lane
        return []
    blocked = tokens(disallow) if disallow else set()
    return [c for c in CANONICAL_VCLASSES if c not in blocked]


def _round(pos: tuple[float, float]) -> list[float]:
    return [round(pos[0], COORDINATE_DECIMALS), round(pos[1], COORDINATE_DECIMALS)]


def _parse_shape(text: str | None) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    for token in (text or "").split():
        parts = token.split(",")
        points.append((float(parts[0]), float(parts[1])))
    return points


def _line(shape: list[tuple[float, float]], projection: Projection) -> dict[str, Any]:
    coords = [_round(projection.to_wgs84(x, y)) for x, y in shape]
    if len(coords) == 1:
        coords = [coords[0], coords[0]]
    return {"type": "LineString", "coordinates": coords}


def _signed_area(ring: list[list[float]]) -> float:
    return (
        sum((a[0] * b[1] - b[0] * a[1]) for a, b in zip(ring, ring[1:] + ring[:1], strict=False))
        / 2.0
    )


def _polygon(shape: list[tuple[float, float]], projection: Projection) -> dict[str, Any] | None:
    """Closed counter-clockwise (RFC 7946) ring, or ``None`` with fewer than 3 distinct vertices."""
    ring: list[list[float]] = []
    for x, y in shape:
        point = _round(projection.to_wgs84(x, y))
        if not ring or ring[-1] != point:
            ring.append(point)
    if len(ring) > 1 and ring[0] == ring[-1]:
        ring.pop()
    if len({tuple(p) for p in ring}) < 3 or _signed_area(ring) == 0.0:
        return None
    if _signed_area(ring) < 0:
        ring.reverse()
    return {"type": "Polygon", "coordinates": [[*ring, ring[0]]]}


def _positions(geometry: dict[str, Any] | None) -> list[list[float]]:
    if geometry is None:
        return []
    coordinates = geometry["coordinates"]
    return coordinates[0] if geometry["type"] == "Polygon" else coordinates


def build_network_geometry(
    net_file: Path,
    net: Any,
    *,
    network_revision_id: str,
    projection: Projection,
    sumo_version: str,
) -> GeometryBuild:
    """The ``NetworkGeometry`` document of ``net_file`` (validated with the contracts model).

    ``net`` is a ``sumolib`` ``Net`` read from the same file (junction traffic-light IDs).
    ``sumo_version`` is the recorded ``netconvert --version``."""
    raw = net_file.read_bytes()
    root = ET.fromstring(raw)
    lanes: list[dict[str, Any]] = []
    internal_shapes: dict[str, list[tuple[float, float]]] = {}
    normal_edges: dict[str, str] = {}  # edge id -> to junction id
    lane_ids: set[str] = set()
    for edge in root.iter("edge"):
        edge_id = edge.get("id", "")
        if edge.get("function", "") != "":
            for lane in edge.iter("lane"):
                internal_shapes[lane.get("id", "")] = _parse_shape(lane.get("shape"))
            continue
        normal_edges[edge_id] = edge.get("to", "")
        for lane in edge.iter("lane"):
            lane_id = lane.get("id", "")
            lane_ids.add(lane_id)
            lanes.append(
                {
                    "laneId": lane_id,
                    "edgeId": edge_id,
                    "index": int(lane.get("index", "0")),
                    "shape": _line(_parse_shape(lane.get("shape")), projection),
                    "widthMeters": float(lane.get("width", DEFAULT_LANE_WIDTH_METERS)),
                    "speedMps": float(lane.get("speed", "0")),
                    "allow": resolve_allow(lane.get("allow"), lane.get("disallow")),
                    "lengthMeters": float(lane.get("length", "0")),
                }
            )
    lanes.sort(key=lambda lane: (lane["edgeId"], lane["index"]))

    connections: dict[str, dict[str, Any]] = {}
    skipped = 0
    for conn in root.iter("connection"):
        from_edge, to_edge = conn.get("from", ""), conn.get("to", "")
        if from_edge not in normal_edges or to_edge not in normal_edges:
            continue  # internal-to-normal links: the via lane of the first hop carries the shape
        via = conn.get("via")
        direction, state = conn.get("dir", ""), conn.get("state", "")
        if (
            not via
            or via not in internal_shapes
            or direction not in DIRECTIONS
            or state not in STATES
        ):
            skipped += 1
            continue
        tls, link = conn.get("tl"), conn.get("linkIndex")
        has_tls = tls is not None and link is not None
        connections.setdefault(
            via,
            {
                "id": via,
                "fromLaneId": f"{from_edge}_{conn.get('fromLane', '0')}",
                "toLaneId": f"{to_edge}_{conn.get('toLane', '0')}",
                "viaLaneId": via,
                "junctionId": normal_edges[from_edge],
                "shape": _line(internal_shapes[via], projection),
                "direction": direction,
                "state": state,
                "tlsLinkIndex": int(link) if has_tls and link is not None else None,
                "tlsId": tls if has_tls else None,
            },
        )
    connection_list = [connections[k] for k in sorted(connections)]

    junctions: list[dict[str, Any]] = []
    for junction in root.iter("junction"):
        if junction.get("type") == "internal":
            continue
        junction_id = junction.get("id", "")
        tls_id = net.getNode(junction_id).getTLSID()
        junctions.append(
            {
                "junctionId": junction_id,
                "type": junction.get("type", ""),
                "position": _round(
                    projection.to_wgs84(
                        float(junction.get("x", "0")), float(junction.get("y", "0"))
                    )
                ),
                "shape": _polygon(_parse_shape(junction.get("shape")), projection),
                "signalized": tls_id is not None,
                "tlsId": tls_id,
            }
        )
    junctions.sort(key=lambda j: j["junctionId"])

    positions = [
        p
        for group in (
            [_positions(lane["shape"]) for lane in lanes]
            + [_positions(c["shape"]) for c in connection_list]
            + [_positions(j["shape"]) for j in junctions]
            + [[j["position"]] for j in junctions]
        )
        for p in group
    ]
    if not positions:
        raise PrepFailure(MANIFEST_INVALID, "network has no geometry")
    lons, lats = [p[0] for p in positions], [p[1] for p in positions]
    document: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "networkRevisionId": network_revision_id,
        "sumoVersion": sumo_version,
        "generatedFrom": sha256_checksum(raw),
        "counts": {
            "edges": len(normal_edges),
            "lanes": len(lanes),
            "connections": len(connection_list),
            "junctions": len(junctions),
        },
        "bboxWgs84": [min(lons), min(lats), max(lons), max(lats)],
        "lanes": lanes,
        "connections": connection_list,
        "junctions": junctions,
    }
    _validate_model(NetworkGeometry, document, "NetworkGeometry")
    return GeometryBuild(document, skipped)
