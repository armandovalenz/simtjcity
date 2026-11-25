"""Decorative sidewalk geometry for ambient pedestrians (sidewalk-geometry proposal, G-2).

Step 1 of the proposal: sidewalks are derived from the network's own edge geometry plus the
sidewalk tags of the OSM ways the edges came from. Nothing here is surveyed. Every line says
where it came from (``DERIVED_OFFSET`` or ``OSM_SIDEWALK_TAG``), and every crossing comes from a
mapped OSM crossing node (``OSM_NODE``). A crossing is never invented.

The artifact is visual only. SUMO never reads it, ``network.net.xml`` and ``id-mapping.json`` are
not touched, and no metric or trajectory depends on it (product.md truthfulness rules 1, 2, 7).

Offsets are computed in the manifest projection (local metres), then converted to WGS84 through
the recorded ``Projection``. SUMO x/y never leaves this module. Output is deterministic: features
are sorted by ID, coordinates are rounded to ``COORDINATE_DECIMALS`` and the document is
serialized as canonical JSON by the caller.
"""

from __future__ import annotations

import math
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import osmium
from shapely.errors import ShapelyError
from shapely.geometry import LineString, MultiLineString

from .artifacts import MANIFEST_INVALID, _round_pos
from .boundary import BoxExtent
from .errors import PrepFailure
from .projection import Projection

SIDEWALKS_SCHEMA_VERSION: Final = "1.0.0"
DECORATIVE_SIDEWALKS: Final = "DECORATIVE_SIDEWALKS"

# Bounds mirror ``@simtj/contracts`` ``constants/bounds.ts`` (TS is the source of truth).
MAX_INDEX_EDGES: Final = 50_000
MAX_INDEX_JUNCTIONS: Final = 50_000
MAX_SIDEWALK_FEATURES: Final = 2 * MAX_INDEX_EDGES + MAX_INDEX_JUNCTIONS
MAX_OSM_IDS_PER_FEATURE: Final = 1_000
MAX_OSM_TAG_VALUE_LENGTH: Final = 64
MAX_SIDEWALK_OFFSET_METERS: Final = 50

# ---------------------------------------------------------------------------
# Offset parameters. ASSUMPTIONS, NOT SURVEYED VALUES.
#
# Nobody measured these in Tijuana. They are plausible urban defaults chosen so that a derived
# line sits just outside the carriageway. Every derived feature records the total distance it was
# offset in ``offsetMeters``, so a consumer can see what was assumed. Changing a value changes the
# artifact bytes, so it must come with a new network revision.
# ---------------------------------------------------------------------------
SIDEWALK_KERB_GAP_METERS: Final = 0.5  # assumed gap between the lane edge and the footpath
SIDEWALK_HALF_WIDTH_METERS: Final = 1.5  # assumed footpath of 3.0 m, centre line at half
DEFAULT_LANE_WIDTH_METERS: Final = 3.2  # SUMO default lane width, used when a lane has none
MIN_SIDEWALK_LENGTH_METERS: Final = 2.0  # a shorter derived piece is dropped, not stretched
MITRE_LIMIT: Final = 2.0  # sharp bends are clipped instead of spiking out

# Road classes that never get a derived or tagged sidewalk (proposal section 5). A way's own
# ``sidewalk=*`` tag does not override this: a tag on a motorway is more likely a data error than
# a footpath, and ambient pedestrians must not walk on one.
SKIPPED_HIGHWAY_CLASSES: Final = frozenset({"motorway", "trunk", "service"})
SKIPPED_HIGHWAY_SUFFIX: Final = "_link"

# ``sidewalk*`` tag values. Anything else is treated as "no information" for that key.
POSITIVE_VALUES: Final = frozenset({"yes", "both", "left", "right", "separate"})
NEGATIVE_VALUES: Final = frozenset({"no", "none"})

LEFT = "LEFT"
RIGHT = "RIGHT"
_SIDE_LETTER = {LEFT: "L", RIGHT: "R"}

Position = tuple[float, float]


# ---------------------------------------------------------------------------
# Inputs
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class SidewalkTags:
    """What a way's ``sidewalk*`` tags say, relative to the way direction.

    ``tagged`` is false when no ``sidewalk*`` key carries a recognised value. When it is true,
    the tags are taken to describe the whole way: a side they do not mention has no sidewalk
    (``sidewalk=left`` means left only).
    """

    tagged: bool = False
    left: bool = False
    right: bool = False


@dataclass(frozen=True)
class WayInfo:
    """The OSM tags of one way the derivation reads."""

    highway: str | None
    sidewalk: SidewalkTags = SidewalkTags()


@dataclass(frozen=True)
class EdgeInput:
    """One directed edge as the deriver reads it: lane shapes in local (projected) metres.

    ``right_lane_shape`` is lane 0 (the right-most lane) and ``left_lane_shape`` the left-most
    lane; with one lane they are equal. The widths are the lane widths in metres.
    """

    edge_id: str
    way_ids: tuple[int, ...]
    right_lane_shape: tuple[Position, ...]
    right_lane_width: float
    left_lane_shape: tuple[Position, ...]
    left_lane_width: float


@dataclass(frozen=True)
class CrossingNode:
    """A mapped OSM crossing node (``highway=crossing``) with its WGS84 position."""

    node_id: int
    lon: float
    lat: float
    crossing: str | None = None


@dataclass(frozen=True)
class SidewalkDerivation:
    """The document plus what had to be left out, so a caller can report it."""

    document: dict[str, Any]
    dropped_features: int
    sidewalk_count: int
    crossing_count: int


# ---------------------------------------------------------------------------
# Tag handling
# ---------------------------------------------------------------------------
def _classify(value: str | None) -> bool | None:
    """True for a positive value, False for a negative one, None for absent or unknown."""
    if value is None:
        return None
    lowered = value.strip().lower()
    if lowered in POSITIVE_VALUES:
        return True
    if lowered in NEGATIVE_VALUES:
        return False
    return None


def parse_sidewalk_tags(tags: Mapping[str, str]) -> SidewalkTags:
    """Read ``sidewalk``, ``sidewalk:both``, ``sidewalk:left`` and ``sidewalk:right``.

    A per-side key overrides ``sidewalk`` and ``sidewalk:both`` for its side.
    """
    left: bool | None = None
    right: bool | None = None
    plain = (tags.get("sidewalk") or "").strip().lower()
    if plain in ("yes", "both", "separate"):
        left = right = True
    elif plain == "left":
        left, right = True, False
    elif plain == "right":
        left, right = False, True
    elif plain in NEGATIVE_VALUES:
        left = right = False
    both = _classify(tags.get("sidewalk:both"))
    if both is not None:
        left = right = both
    left_tag = _classify(tags.get("sidewalk:left"))
    right_tag = _classify(tags.get("sidewalk:right"))
    if left_tag is not None:
        left = left_tag
    if right_tag is not None:
        right = right_tag
    if left is None and right is None:
        return SidewalkTags()
    return SidewalkTags(tagged=True, left=bool(left), right=bool(right))


def is_skipped_class(highway: str | None) -> bool:
    """True when the road class never gets a sidewalk (or the class is unknown)."""
    if highway is None:
        return True
    return highway in SKIPPED_HIGHWAY_CLASSES or highway.endswith(SKIPPED_HIGHWAY_SUFFIX)


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------
def _offset_line(shape: Sequence[Position], distance: float, side: str) -> list[Position] | None:
    """Offset ``shape`` by ``distance`` metres to ``side`` of its direction, in local metres.

    Returns None when the offset collapses, is shorter than ``MIN_SIDEWALK_LENGTH_METERS`` or
    cannot be computed. Never returns a made-up fallback. Shapely's positive distance is the
    LEFT of the direction of travel.
    """
    if len(shape) < 2:
        return None
    signed = distance if side == LEFT else -distance
    try:
        base = LineString(shape)
        if base.length <= 0:
            return None
        shifted = base.offset_curve(signed, join_style="mitre", mitre_limit=MITRE_LIMIT)
    except (ShapelyError, ValueError):
        return None
    if isinstance(shifted, MultiLineString):
        parts = [g for g in shifted.geoms if not g.is_empty]
        if not parts:
            return None
        shifted = max(parts, key=lambda g: (g.length, tuple(g.coords)[0]))
    if not isinstance(shifted, LineString) or shifted.is_empty:
        return None
    if shifted.length < MIN_SIDEWALK_LENGTH_METERS:
        return None
    return [(float(c[0]), float(c[1])) for c in shifted.coords]


def _to_wgs84(line: Sequence[Position], projection: Projection) -> list[Position] | None:
    """Convert to rounded WGS84, drop repeated positions, need two distinct ones."""
    out: list[Position] = []
    for x, y in line:
        position = _round_pos(projection.to_wgs84(x, y))
        if not out or out[-1] != position:
            out.append(position)
    return out if len(out) >= 2 else None


# ---------------------------------------------------------------------------
# Per-edge rules
# ---------------------------------------------------------------------------
def _is_reversed(edge_id: str) -> bool:
    """SUMO names the reverse of OSM way ``123`` ``-123``; the way frame is flipped for it."""
    return edge_id.startswith("-")


def _opposite_id(edge_id: str) -> str:
    return edge_id[1:] if _is_reversed(edge_id) else "-" + edge_id


def _host_way(edge: EdgeInput, ways: Mapping[int, WayInfo]) -> tuple[int, WayInfo] | None:
    """The first (lowest id) way of the edge that the OSM extract describes."""
    for way_id in sorted(edge.way_ids):
        info = ways.get(way_id)
        if info is not None:
            return way_id, info
    return None


def planned_sides(edge_id: str, two_way: bool, way: WayInfo) -> list[tuple[str, str]]:
    """The ``(edge side, source)`` pairs an edge gets, before any geometry is computed.

    - A skipped road class gets none.
    - An untagged way gets the RIGHT side of each directed edge (``DERIVED_OFFSET``). Both
      directions of a two-way road are separate edges, so both sides of the street are covered.
      The LEFT side of a one-way edge is added only when a tag asks for it (proposal section 5).
    - A tagged way gets exactly the sides its tags name (``OSM_SIDEWALK_TAG``). ``sidewalk=no``
      gives none. Tag sides are relative to the way direction, so for a reversed edge
      (``-<wayId>``) the edge's RIGHT is the way's LEFT.
    """
    if is_skipped_class(way.highway):
        return []
    tags = way.sidewalk
    if not tags.tagged:
        return [(RIGHT, "DERIVED_OFFSET")]
    reversed_edge = _is_reversed(edge_id)
    candidates = [RIGHT] if two_way else [RIGHT, LEFT]
    planned: list[tuple[str, str]] = []
    for edge_side in candidates:
        way_side = edge_side
        if reversed_edge:
            way_side = LEFT if edge_side == RIGHT else RIGHT
        wanted = tags.left if way_side == LEFT else tags.right
        if wanted:
            planned.append((edge_side, "OSM_SIDEWALK_TAG"))
    return planned


def _sidewalk_feature(
    edge: EdgeInput,
    way_id: int,
    way: WayInfo,
    side: str,
    source: str,
    projection: Projection,
) -> dict[str, Any] | None:
    if side == RIGHT:
        shape, lane_width = edge.right_lane_shape, edge.right_lane_width
    else:
        shape, lane_width = edge.left_lane_shape, edge.left_lane_width
    width = (
        lane_width if math.isfinite(lane_width) and lane_width > 0 else DEFAULT_LANE_WIDTH_METERS
    )
    distance = width / 2.0 + SIDEWALK_KERB_GAP_METERS + SIDEWALK_HALF_WIDTH_METERS
    if distance > MAX_SIDEWALK_OFFSET_METERS:
        return None
    local = _offset_line(shape, distance, side)
    if local is None:
        return None
    coordinates = _to_wgs84(local, projection)
    if coordinates is None:
        return None
    properties: dict[str, Any] = {
        "kind": "sidewalk",
        "source": source,
        "side": side,
        "hostEdgeId": edge.edge_id,
        "osmWayIds": sorted(set(edge.way_ids))[:MAX_OSM_IDS_PER_FEATURE] or [way_id],
        "offsetMeters": round(distance, 3),
    }
    if way.highway is not None and len(way.highway) <= MAX_OSM_TAG_VALUE_LENGTH:
        properties["highwayClass"] = way.highway
    return {
        "type": "Feature",
        "id": f"sw:{edge.edge_id}:{_SIDE_LETTER[side]}",
        "geometry": {"type": "LineString", "coordinates": [list(c) for c in coordinates]},
        "properties": properties,
    }


def _crossing_feature(node: CrossingNode) -> dict[str, Any]:
    properties: dict[str, Any] = {
        "kind": "crossing",
        "source": "OSM_NODE",
        "osmNodeId": node.node_id,
    }
    value = node.crossing
    if (
        value is not None
        and 1 <= len(value) <= MAX_OSM_TAG_VALUE_LENGTH
        and value[0].isascii()
        and value[0].islower()
        and all(c.isascii() and (c.islower() or c == "_") for c in value)
    ):
        properties["crossing"] = value
    return {
        "type": "Feature",
        "id": f"cr:{node.node_id}",
        "geometry": {
            "type": "Point",
            "coordinates": list(_round_pos((node.lon, node.lat))),
        },
        "properties": properties,
    }


# ---------------------------------------------------------------------------
# The deriver
# ---------------------------------------------------------------------------
def derive_sidewalks(
    edges: Iterable[EdgeInput],
    ways: Mapping[int, WayInfo],
    crossings: Iterable[CrossingNode],
    *,
    network_revision_id: str,
    projection: Projection,
    max_features: int = MAX_SIDEWALK_FEATURES,
) -> SidewalkDerivation:
    """Build the ``SidewalksFeatureCollection`` document.

    ``edges`` and ``crossings`` may arrive in any order; features are sorted by ID so equal
    inputs give equal bytes. When the result would pass ``max_features``, crossings are dropped
    first, then lines, in descending ID order, and ``dropped_features`` says how many.
    """
    edge_list = sorted(edges, key=lambda e: e.edge_id)
    known_ids = {e.edge_id for e in edge_list}
    lines: list[dict[str, Any]] = []
    for edge in edge_list:
        host = _host_way(edge, ways)
        if host is None:
            continue  # no OSM way to read a class from; do not guess
        way_id, way = host
        two_way = _opposite_id(edge.edge_id) in known_ids
        for side, source in planned_sides(edge.edge_id, two_way, way):
            feature = _sidewalk_feature(edge, way_id, way, side, source, projection)
            if feature is not None:
                lines.append(feature)
    seen_nodes: set[int] = set()
    points: list[dict[str, Any]] = []
    for node in sorted(crossings, key=lambda n: n.node_id):
        if node.node_id in seen_nodes or node.node_id < 1:
            continue
        if not (math.isfinite(node.lon) and math.isfinite(node.lat)):
            continue
        seen_nodes.add(node.node_id)
        points.append(_crossing_feature(node))
    lines.sort(key=lambda f: f["id"])
    points.sort(key=lambda f: f["id"])
    dropped = 0
    overflow = len(lines) + len(points) - max_features
    if overflow > 0:
        from_points = min(overflow, len(points))
        if from_points:
            del points[len(points) - from_points :]
        from_lines = overflow - from_points
        if from_lines:
            del lines[len(lines) - from_lines :]
        dropped = overflow
    features = sorted(lines + points, key=lambda f: f["id"])
    document = {
        "type": "FeatureCollection",
        "schemaVersion": SIDEWALKS_SCHEMA_VERSION,
        "networkRevisionId": network_revision_id,
        "visualOnly": True,
        "dataLabel": DECORATIVE_SIDEWALKS,
        "features": features,
    }
    return SidewalkDerivation(document, dropped, len(lines), len(points))


# ---------------------------------------------------------------------------
# Adapters: sumolib network and OSM extract
# ---------------------------------------------------------------------------
def edge_inputs_from_net(net: Any, way_ids_by_edge: Mapping[str, Sequence[int]]) -> list[EdgeInput]:
    """``EdgeInput`` for every normal edge of a sumolib ``Net`` read with internal edges."""
    inputs: list[EdgeInput] = []
    for edge in net.getEdges(withInternal=True):
        if edge.getFunction() != "":
            continue
        lanes = edge.getLanes()
        if not lanes:
            continue
        right, left = lanes[0], lanes[-1]
        inputs.append(
            EdgeInput(
                edge_id=edge.getID(),
                way_ids=tuple(way_ids_by_edge.get(edge.getID(), ())),
                right_lane_shape=tuple((float(p[0]), float(p[1])) for p in right.getShape()),
                right_lane_width=float(right.getWidth()),
                left_lane_shape=tuple((float(p[0]), float(p[1])) for p in left.getShape()),
                left_lane_width=float(left.getWidth()),
            )
        )
    return inputs


def way_ids_from_id_mapping(id_mapping: Mapping[str, Any]) -> dict[str, tuple[int, ...]]:
    """``edgeId`` to OSM way IDs, from the ``IdMapping`` document the revision already wrote."""
    return {
        entry["edgeId"]: tuple(int(w) for w in entry["osmWayIds"]) for entry in id_mapping["edges"]
    }


def read_osm_sidewalk_inputs(
    osm_file: Path, wanted_way_ids: Collection[int], area: BoxExtent
) -> tuple[dict[int, WayInfo], list[CrossingNode]]:
    """Way tags and mapped crossing nodes from the clipped extract.

    Only ways in ``wanted_way_ids`` are read. Crossing nodes are ``highway=crossing`` nodes
    inside ``area`` (the buffered boundary): a node outside it has no network around it.
    """
    wanted = set(wanted_way_ids)
    ways: dict[int, WayInfo] = {}
    crossings: list[CrossingNode] = []
    for node in osmium.FileProcessor(str(osm_file), osmium.osm.NODE):
        if node.tags.get("highway") != "crossing":
            continue
        location = node.location
        if not location.valid() or not area.contains(location.lon, location.lat):
            continue
        crossings.append(
            CrossingNode(node.id, location.lon, location.lat, node.tags.get("crossing"))
        )
    for way in osmium.FileProcessor(str(osm_file), osmium.osm.WAY):
        if way.id not in wanted:
            continue
        tags = {t.k: t.v for t in way.tags}
        ways[way.id] = WayInfo(tags.get("highway"), parse_sidewalk_tags(tags))
    return ways, crossings


def build_sidewalks(
    net: Any,
    id_mapping: Mapping[str, Any],
    osm_file: Path,
    *,
    network_revision_id: str,
    projection: Projection,
    area: BoxExtent,
) -> SidewalkDerivation:
    """Derive sidewalks for a built network and validate the document against the contract."""
    from simtj_contracts.validation import parse_contract

    way_ids = way_ids_from_id_mapping(id_mapping)
    wanted = {w for ids in way_ids.values() for w in ids}
    ways, crossings = read_osm_sidewalk_inputs(osm_file, wanted, area)
    result = derive_sidewalks(
        edge_inputs_from_net(net, way_ids),
        ways,
        crossings,
        network_revision_id=network_revision_id,
        projection=projection,
    )
    if not parse_contract("SidewalksFeatureCollection", result.document).ok:
        raise PrepFailure(MANIFEST_INVALID, "SidewalksFeatureCollection failed validation")
    return result


__all__ = [
    "CrossingNode",
    "EdgeInput",
    "SidewalkDerivation",
    "SidewalkTags",
    "WayInfo",
    "build_sidewalks",
    "derive_sidewalks",
    "is_skipped_class",
    "parse_sidewalk_tags",
    "planned_sides",
]
