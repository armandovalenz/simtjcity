"""OSM extraction with the complete-ways strategy (Requirements 2.2, 2.3).

Keeps every way of a configured highway type that has a node inside the Buffered_Boundary,
together with all of that way's nodes (so approach roads are not severed), plus the bus
route relations of kept ways when ``include_transit`` is set. Output is deterministic OSM XML
without ``user``, ``uid``, ``changeset``, ``timestamp`` or ``version``.

Source order is preserved, which is id order for any standard OSM file, so equal inputs give
equal bytes. Upstream OSM is only read, never modified.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import osmium
from osmium.osm import mutable

from simtj_geoprep.boundary import BoxExtent
from simtj_geoprep.errors import GeoValidationError
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.transit import STOP_ROLES

GENERATOR = "simtj-geoprep"
_OUTPUT_FORMAT = "osm.xml,add_metadata=false,xml_josm_upload=false"
_MEMBER_TYPE = {"n": "node", "w": "way", "r": "relation"}


@dataclass(frozen=True)
class ExtractStats:
    node_count: int
    way_count: int
    relation_count: int


def _tags(obj: object) -> dict[str, str]:
    return {t.k: t.v for t in obj.tags}  # type: ignore[attr-defined]


def extract_osm(
    source: Path,
    destination: Path,
    boundary: BoxExtent,
    settings: ConversionSettings,
) -> ExtractStats:
    """Write the clipped extract of ``source`` for the already buffered ``boundary``.

    ``destination`` must not exist: extracts are immutable artifacts.
    """
    if not source.is_file():
        raise GeoValidationError("OSM source file is missing", "source")
    if destination.exists():
        raise GeoValidationError("destination already exists", "destination")

    highway_types = frozenset(settings.highway_types)
    route_types = frozenset(settings.transit_route_types)

    # Pass 1: nodes inside the Buffered_Boundary.
    inside: set[int] = set()
    for node in osmium.FileProcessor(str(source), osmium.osm.NODE):
        loc = node.location
        if loc.valid() and boundary.contains(loc.lon, loc.lat):
            inside.add(node.id)

    # Pass 2: complete ways, i.e. every way of a kept type with a node inside, whole.
    kept_ways: set[int] = set()
    way_nodes: set[int] = set()
    needed_nodes: set[int] = set()
    for way in osmium.FileProcessor(str(source), osmium.osm.WAY):
        if _tags(way).get("highway") not in highway_types:
            continue
        refs = [n.ref for n in way.nodes]
        if any(ref in inside for ref in refs):
            kept_ways.add(way.id)
            way_nodes.update(refs)
            needed_nodes.update(refs)

    # Pass 3: route relations of kept ways, and their stop nodes.
    kept_relations: set[int] = set()
    if settings.include_transit:
        for rel in osmium.FileProcessor(str(source), osmium.osm.RELATION):
            tags = _tags(rel)
            if tags.get("type") != "route" or tags.get("route") not in route_types:
                continue
            members = [(m.type, m.ref, m.role) for m in rel.members]
            if any(t == "w" and ref in kept_ways for t, ref, _ in members):
                kept_relations.add(rel.id)
                needed_nodes.update(
                    ref for t, ref, role in members if t == "n" and role in STOP_ROLES
                )

    # Pass 4: write nodes, ways, relations without metadata.
    header = osmium.io.Header()
    header.set("generator", GENERATOR)
    written_nodes: set[int] = set()
    written_ways: set[int] = set()
    relation_count = 0
    out = osmium.io.File(str(destination), _OUTPUT_FORMAT)
    writer = osmium.SimpleWriter(out, 4194304, header)
    try:
        for obj in osmium.FileProcessor(str(source)):
            if obj.is_node():
                if obj.id in needed_nodes and obj.location.valid():
                    writer.add_node(mutable.Node(id=obj.id, location=obj.location, tags=_tags(obj)))
                    written_nodes.add(obj.id)
            elif obj.is_way():
                if obj.id in kept_ways:
                    refs = [n.ref for n in obj.nodes]
                    writer.add_way(mutable.Way(id=obj.id, nodes=refs, tags=_tags(obj)))
                    written_ways.add(obj.id)
            elif obj.is_relation() and obj.id in kept_relations:
                members = [
                    (_MEMBER_TYPE[m.type], m.ref, m.role)
                    for m in obj.members
                    if (m.type == "w" and m.ref in written_ways)
                    or (m.type == "n" and m.ref in written_nodes)
                ]
                writer.add_relation(mutable.Relation(id=obj.id, members=members, tags=_tags(obj)))
                relation_count += 1
    finally:
        writer.close()

    missing = way_nodes - written_nodes
    if missing:
        destination.unlink(missing_ok=True)
        raise GeoValidationError(
            f"source extract is incomplete: {len(missing)} referenced nodes are missing", "source"
        )
    return ExtractStats(len(written_nodes), len(written_ways), relation_count)
