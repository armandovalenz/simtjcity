"""Transit_Route_Deriver: base transit routes from OSM route relations (Requirement 10.9 to 10.11).

Pure, no I/O. GP-24 rules: only stop-role members that map to a transit stop of the
revision count; ``stop_ids`` keep member order and drop later repeats; a relation with
fewer than 2 or more than ``MAX_STOPS_PER_ROUTE`` mapped stops is excluded; headways come
from ``interval`` or the default. Headways are assumptions, never observed data (A-36).
"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from simtj_contracts import IdMapping, NetworkIdIndex

# The three bounds below mirror ``simtj_contracts._generated.constants`` (not public API).
MAX_STOPS_PER_ROUTE = 100
MAX_HEADWAY_MINUTES = 120
MAX_NAME_LENGTH = 120

STOP_ROLES = frozenset({"stop", "stop_entry_only", "stop_exit_only"})
_ROUTE_ID_PREFIX = "osm-route-"
_NUMBER = r"[0-9]+(?:\.[0-9]+)?"
_MINUTES_RE = re.compile(rf"^{_NUMBER}$")
_HHMM_RE = re.compile(r"^([0-9]+):([0-9]{1,2})$")
_HHMMSS_RE = re.compile(r"^([0-9]+):([0-9]{1,2}):([0-9]{1,2}(?:\.[0-9]+)?)$")

HeadwaySource = Literal["OSM_INTERVAL", "DEFAULT"]
ExclusionReason = Literal["TOO_FEW_MAPPED_STOPS", "TOO_MANY_MAPPED_STOPS"]


@dataclass(frozen=True)
class OsmRouteRelation:
    relation_id: int
    tags: Mapping[str, str]
    members: tuple[tuple[Literal["n", "w"], int, str], ...]  # (type, ref, role)


@dataclass(frozen=True)
class BaseTransitRoute:
    route_id: str
    name: str | None
    stop_ids: tuple[str, ...]
    headway_minutes: int


@dataclass(frozen=True)
class TransitDerivation:
    routes: tuple[BaseTransitRoute, ...]  # sorted by route_id
    headway_sources: tuple[tuple[str, HeadwaySource], ...]  # sorted by route_id
    excluded: tuple[tuple[int, ExclusionReason], ...]  # sorted by relation id


def transit_route_id_for(relation_id: int) -> str:
    return f"{_ROUTE_ID_PREFIX}{relation_id}"


def _round_half_up(value: float) -> int:
    return math.floor(value + 0.5)


def parse_interval_minutes(value: str | None) -> int | None:
    """Parse an OSM ``interval`` (``m``, ``hh:mm`` or ``hh:mm:ss``) to whole minutes.

    Returns ``None`` when unparseable or outside ``1..MAX_HEADWAY_MINUTES``.
    """
    if value is None:
        return None
    text = value.strip()
    minutes: float
    if _MINUTES_RE.match(text):
        minutes = float(text)
    elif (m := _HHMM_RE.match(text)) is not None:
        minutes = int(m.group(1)) * 60 + int(m.group(2))
    elif (m := _HHMMSS_RE.match(text)) is not None:
        minutes = int(m.group(1)) * 60 + int(m.group(2)) + float(m.group(3)) / 60
    else:
        return None
    if not math.isfinite(minutes):
        return None
    rounded = _round_half_up(minutes)
    return rounded if 1 <= rounded <= MAX_HEADWAY_MINUTES else None


def _is_stop_role(role: str) -> bool:
    return role in STOP_ROLES or role.startswith("platform")


def derive_transit_routes(
    relations: Sequence[OsmRouteRelation],
    index: NetworkIdIndex,
    id_mapping: IdMapping,
    default_headway_minutes: int,
) -> TransitDerivation:
    known_stops = frozenset(index.transit_stop_ids)
    stop_by_ref: dict[tuple[str, int], str] = {}
    for stop in id_mapping.transit_stops:
        if stop.stop_id not in known_stops:
            continue
        for ref in stop.osm_refs:
            stop_by_ref.setdefault(("n" if ref.type == "node" else "w", ref.id), stop.stop_id)

    routes: list[BaseTransitRoute] = []
    sources: list[tuple[str, HeadwaySource]] = []
    excluded: list[tuple[int, ExclusionReason]] = []
    seen_relations: set[int] = set()
    for relation in relations:
        if relation.relation_id in seen_relations:
            continue
        seen_relations.add(relation.relation_id)
        stop_ids: list[str] = []
        seen_stops: set[str] = set()
        for member_type, ref, role in relation.members:
            if not _is_stop_role(role):
                continue
            stop_id = stop_by_ref.get((member_type, ref))
            if stop_id is None or stop_id in seen_stops:
                continue
            seen_stops.add(stop_id)
            stop_ids.append(stop_id)
        if len(stop_ids) < 2:
            excluded.append((relation.relation_id, "TOO_FEW_MAPPED_STOPS"))
            continue
        if len(stop_ids) > MAX_STOPS_PER_ROUTE:
            excluded.append((relation.relation_id, "TOO_MANY_MAPPED_STOPS"))
            continue
        route_id = transit_route_id_for(relation.relation_id)
        parsed = parse_interval_minutes(relation.tags.get("interval"))
        source: HeadwaySource = "OSM_INTERVAL" if parsed is not None else "DEFAULT"
        # Assumption: an empty or over-long name is omitted rather than truncated.
        name = relation.tags.get("name")
        if name is not None and not 1 <= len(name) <= MAX_NAME_LENGTH:
            name = None
        routes.append(
            BaseTransitRoute(
                route_id,
                name,
                tuple(stop_ids),
                parsed if parsed is not None else default_headway_minutes,
            )
        )
        sources.append((route_id, source))

    return TransitDerivation(
        routes=tuple(sorted(routes, key=lambda r: r.route_id)),
        headway_sources=tuple(sorted(sources)),
        excluded=tuple(sorted(excluded)),
    )
