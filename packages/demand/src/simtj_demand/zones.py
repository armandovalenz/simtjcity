"""Zone index, effective zones and districts TAZ writer (requirements 1.8, 13.1 to 13.5)."""

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal
from xml.parsers import expat
from xml.sax.saxutils import quoteattr

from simtj_contracts import TrafficInput, ZoneSet

from simtj_demand.errors import BuilderError

ZoneKind = Literal["INTERNAL", "SURROUNDING"]

_ALLOWED_ELEMENTS = frozenset({"additional", "taz", "tazSource", "tazSink"})


@dataclass(frozen=True)
class ZoneRecord:
    zone_id: str
    kind: ZoneKind
    gateway_edge_ids: frozenset[str]
    source_edge_ids: frozenset[str]
    sink_edge_ids: frozenset[str]


@dataclass(frozen=True)
class ZoneIndex:
    zones: Mapping[str, ZoneRecord]

    @staticmethod
    def from_artifacts(zone_set: ZoneSet, taz_xml: bytes) -> "ZoneIndex":
        taz = _parse_taz(taz_xml)
        records: dict[str, ZoneRecord] = {}
        for feature in zone_set.features:
            p = feature.properties
            records[p.zone_id] = ZoneRecord(
                zone_id=p.zone_id,
                kind=p.kind,
                gateway_edge_ids=frozenset(p.gateway_edge_ids),
                source_edge_ids=frozenset(p.source_edge_ids),
                sink_edge_ids=frozenset(p.sink_edge_ids),
            )
        expected = {z: (r.source_edge_ids, r.sink_edge_ids) for z, r in records.items()}
        if taz != expected:
            raise BuilderError("ZONE_SET_CHECKSUM_MISMATCH")
        return ZoneIndex(zones=records)


@dataclass(frozen=True)
class EffectiveZone:
    zone_id: str
    kind: ZoneKind
    sources: tuple[str, ...]
    sinks: tuple[str, ...]


def _parse_taz(taz_xml: bytes) -> dict[str, tuple[frozenset[str], frozenset[str]]]:
    """Parse ``zones.taz.xml`` with the parseTaz element whitelist; DTDs and entities refused."""
    parser = expat.ParserCreate()
    stack: list[str] = []
    sources: dict[str, set[str]] = {}
    sinks: dict[str, set[str]] = {}
    current: list[str | None] = [None]

    def refuse(*_args: object) -> None:
        raise ValueError("DTD or entity declaration")

    def start(name: str, attrs: dict[str, str]) -> None:
        if name not in _ALLOWED_ELEMENTS:
            raise ValueError("element not allowed")
        stack.append(name)
        if name == "taz":
            zone_id = attrs["id"]
            if zone_id in sources:
                raise ValueError("duplicate taz")
            sources[zone_id] = set()
            sinks[zone_id] = set()
            current[0] = zone_id
        elif name in ("tazSource", "tazSink"):
            zone_id = current[0]
            if zone_id is None:
                raise ValueError("misplaced element")
            (sources if name == "tazSource" else sinks)[zone_id].add(attrs["id"])

    def end(name: str) -> None:
        stack.pop()
        if name == "taz":
            current[0] = None

    parser.StartDoctypeDeclHandler = refuse
    parser.EntityDeclHandler = refuse
    parser.StartElementHandler = start
    parser.EndElementHandler = end
    try:
        parser.Parse(taz_xml, True)
    except (expat.ExpatError, ValueError, KeyError) as exc:
        raise BuilderError("ZONE_SET_CHECKSUM_MISMATCH") from exc
    return {z: (frozenset(sources[z]), frozenset(sinks[z])) for z in sources}


def effective_zones(
    index: ZoneIndex, traffic_inputs: Sequence[TrafficInput]
) -> dict[str, EffectiveZone]:
    """Internal zones keep the zone set lists; Surrounding zones use their marked inputs (13.5)."""
    marked_sources: dict[str, set[str]] = {}
    marked_sinks: dict[str, set[str]] = {}
    for item in traffic_inputs:
        if item.direction in ("SOURCE", "BOTH"):
            marked_sources.setdefault(item.zone_id, set()).add(item.edge_id)
        if item.direction in ("SINK", "BOTH"):
            marked_sinks.setdefault(item.zone_id, set()).add(item.edge_id)
    result: dict[str, EffectiveZone] = {}
    for zone_id, record in index.zones.items():
        if record.kind == "INTERNAL":
            sources, sinks = record.source_edge_ids, record.sink_edge_ids
        else:
            sources = frozenset(marked_sources.get(zone_id, ()))
            sinks = frozenset(marked_sinks.get(zone_id, ()))
        result[zone_id] = EffectiveZone(
            zone_id=zone_id,
            kind=record.kind,
            sources=tuple(sorted(sources)),
            sinks=tuple(sorted(sinks)),
        )
    return result


def taz_aliases(zone_ids: Iterable[str]) -> dict[str, str]:
    """``zoneId`` to ``t0000``, ``t0001``, ... in code-unit order of the zone IDs (SD-3)."""
    return {zone_id: f"t{k:04d}" for k, zone_id in enumerate(sorted(set(zone_ids)))}


def write_districts_taz(
    effective: Mapping[str, EffectiveZone], aliases: Mapping[str, str]
) -> bytes:
    """``<additional>`` with one ``<taz>`` per zone in alias order; no comments, no shape."""
    lines = ["<additional>"]
    for zone_id in sorted(effective, key=lambda z: aliases[z]):
        zone = effective[zone_id]
        lines.append(f"    <taz id={quoteattr(aliases[zone_id])}>")
        for edge_id in sorted(zone.sources):
            lines.append(f'        <tazSource id={quoteattr(edge_id)} weight="1.00"/>')
        for edge_id in sorted(zone.sinks):
            lines.append(f'        <tazSink id={quoteattr(edge_id)} weight="1.00"/>')
        lines.append("    </taz>")
    lines.append("</additional>")
    return ("\n".join(lines) + "\n").encode("utf-8")
