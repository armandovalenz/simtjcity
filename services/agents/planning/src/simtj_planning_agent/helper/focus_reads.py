"""Focus tools of the AI Helper (DC-53): ``get_focus_area`` and ``find_streets``.
Both read the roads document the Helper already reads, bound to the request's study area and
network revision. The focus (centre, bounds) comes only from the validated request; the model may
pass a smaller radius and a ranking, never coordinates. Whole-run congestion per road segment
comes from the ``EdgeMetrics`` of the run open in the replay, when there is one. It is simulated
output over synthetic demand, and the class is the one the congestion layer draws. There is no
citation shape for a per-edge metric, so those values are returned uncited: the cited facts are the
road segments, intersections and the run itself.
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Final

from simtj_planning_agent.helper.citations import CitationLedger
from simtj_planning_agent.helper.focus import (
    MAX_RADIUS_M,
    MIN_RADIUS_M,
    NO_DATA,
    Bounds,
    FocusArea,
    Position,
    congestion_class,
    congestion_rank,
    distance_m,
    name_matches,
    rounded,
    valid_position,
)
from simtj_planning_agent.helper.scenario_reads import ScenarioReads
from simtj_planning_agent.helper.tool_errors import INVALID, DataMissing, ToolError
from simtj_planning_agent.tools.roads import EdgeFeature, Roads

# Each returned road segment, intersection and street is cited, and a turn holds at most 20
# citations (``MAX_CITATIONS``). So the lists stay below that: the rest is counted, not listed.
MAX_FOCUS_EDGES: Final = 12
MAX_FOCUS_JUNCTIONS: Final = 6
MAX_STREET_GROUPS: Final = 5
MAX_EDGES_PER_STREET: Final = 2
MAX_QUERY_CHARS: Final = 64
RANKINGS: Final = ("congestion", "distance")
NO_FOCUS: Final = {"available": False, "reason": "NO_FOCUS"}
NO_NETWORK_REVISION: Final = {"available": False, "reason": "NO_NETWORK_REVISION"}
LANDMARK_NOTE: Final = (
    "Landmarks and places (monuments, shops, buildings) are labels of the basemap and are not in "
    "the network data. Only road segment and roundabout names are searched."
)

FOCUS_TOOL_NAMES: Final = ("get_focus_area", "find_streets")
FOCUS_TOOL_DESCRIPTIONS: Final[dict[str, tuple[str, dict[str, Any]]]] = {
    "get_focus_area": (
        "Road segments and intersections inside the area the user is looking at on the map (the "
        "request focus; you cannot pass coordinates). Each road segment has its street name, "
        "lane count and speed; each intersection has a signal flag. When a run is open in the "
        "replay, each road segment also has the whole-run congestion class and mean occupancy "
        "the congestion layer shows (simulated, synthetic demand, not a value at the current "
        "moment). Use rankBy 'congestion' for traffic-jam questions. radiusMeters narrows the "
        "area around the focus center. The list is capped; the counts say how many exist.",
        {
            "radiusMeters": {"type": "integer", "minimum": MIN_RADIUS_M, "maximum": MAX_RADIUS_M},
            "rankBy": {"type": "string", "enum": list(RANKINGS)},
        },
    ),
    "find_streets": (
        "Search street and roundabout names of the current network revision, ignoring case and "
        "accents. Returns matching road segments and a position for each street. Places such as "
        "monuments or shops are basemap labels, not network data: search a street or roundabout "
        "name instead (for example 'Glorieta'), or ask the user to select or zoom to the place.",
        {"name": {"type": "string", "minLength": 1, "maxLength": MAX_QUERY_CHARS}},
    ),
}


@dataclass(frozen=True, slots=True)
class FocusScope:
    """From the validated request only."""

    center: Position | None = None
    bounds: Bounds | None = None


def focus_scope(context: Mapping[str, Any]) -> FocusScope:
    """The focus of a wire ``HelperChatContext``; ``FocusScope()`` when there is none."""
    focus = context.get("focus")
    if not isinstance(focus, Mapping):
        return FocusScope()
    center = valid_position(focus.get("center"))
    raw = focus.get("bounds")
    bounds = (
        (float(raw[0]), float(raw[1]), float(raw[2]), float(raw[3]))
        if isinstance(raw, list | tuple) and len(raw) == 4
        else None
    )
    return FocusScope(center, bounds)


def _positions(edge: EdgeFeature) -> list[Position]:
    if edge.geometry is None:
        return []
    return [p for raw in edge.geometry.coordinates if (p := valid_position(raw)) is not None]


def _midpoint(positions: list[Position]) -> Position:
    return positions[len(positions) // 2]


class FocusReads:
    def __init__(
        self,
        *,
        scope: FocusScope,
        roads: Callable[[], Roads | None],
        scenario_reads: ScenarioReads,
        citations: CitationLedger,
    ) -> None:
        self._scope = scope
        self._roads = roads
        self._scenario = scenario_reads
        self._citations = citations

    def bodies(self) -> dict[str, Callable[[Mapping[str, Any]], dict[str, Any]]]:
        return {"get_focus_area": self.get_focus_area, "find_streets": self.find_streets}

    # ------------------------------------------------------------------ get_focus_area
    def get_focus_area(self, args: Mapping[str, Any]) -> dict[str, Any]:
        radius = args.get("radiusMeters")
        rank_by = args.get("rankBy", "distance")
        if radius is not None and (
            isinstance(radius, bool)
            or not isinstance(radius, int)
            or not MIN_RADIUS_M <= radius <= MAX_RADIUS_M
        ):
            raise ToolError(dict(INVALID))
        if rank_by not in RANKINGS:
            raise ToolError(dict(INVALID))
        roads = self._roads()
        if roads is None:
            return dict(NO_NETWORK_REVISION)
        if self._scope.center is None:
            return dict(NO_FOCUS)
        area = FocusArea(self._scope.center, self._scope.bounds, radius)
        revision = roads.network_revision_id
        metrics, metrics_reason = self._whole_run_metrics(revision)
        in_area = self._edges_in_area(roads, area)
        congested = metrics is not None
        rows = [self._edge_row(e, p, d, metrics) for e, p, d in in_area]
        counts: dict[str, int] = {}
        for row in rows:
            key = row.get("congestionClass", NO_DATA)
            counts[key] = counts.get(key, 0) + 1
        if rank_by == "congestion" and congested:
            rows.sort(
                key=lambda r: (
                    -congestion_rank(r["congestionClass"]),
                    -r.get("occupancyPercent", 0.0),
                    r["distanceFromCenterM"],
                )
            )
        else:
            rows.sort(key=lambda r: r["distanceFromCenterM"])
        run_cited = metrics is not None and self._citations.cite_run(metrics["runId"], revision)
        listed = []
        for row in rows:
            if len(listed) >= MAX_FOCUS_EDGES:
                break
            if self._citations.cite_edge(row["edgeId"], revision):
                listed.append(row)
        junctions = self._junctions_in_area(roads, area, revision)
        payload: dict[str, Any] = {
            "networkRevisionId": revision,
            "focusCenter": rounded(self._scope.center),
            "areaRadiusMeters": area.radius_m,
            "areaFromBounds": self._scope.bounds is not None and area.radius_m is None,
            "roadSegmentsInArea": len(in_area),
            "roadSegments": listed,
            "roadSegmentsListed": len(listed),
            "intersectionsInArea": junctions["total"],
            "signalizedIntersectionsInArea": junctions["signalized"],
            "intersections": junctions["items"],
            "rankedBy": "congestion" if (rank_by == "congestion" and congested) else "distance",
        }
        if metrics is not None and run_cited:
            payload["congestion"] = {
                "available": True,
                "runId": metrics["runId"],
                "simulated": True,
                "wholeRun": True,
                "syntheticDemand": True,
                "note": (
                    "Whole-run mean per road segment, the class the congestion layer draws. "
                    "Not a value at the current moment and not observed traffic."
                ),
                "roadSegmentsByClass": counts,
            }
        else:
            payload["congestion"] = {"available": False, "reason": metrics_reason or "NOT_CITABLE"}
            for row in listed:
                for field in ("congestionClass", "occupancyPercent", "meanWaitingTimeSeconds"):
                    row.pop(field, None)
        return payload

    def _whole_run_metrics(self, revision: str) -> tuple[dict[str, Any] | None, str | None]:
        try:
            doc = self._scenario.edge_metrics(revision)
        except DataMissing as missing:
            return None, str(missing.payload["reason"])
        except ToolError:
            return None, "NOT_AVAILABLE"
        return {"runId": doc["runId"], "byEdge": {i["edgeId"]: i for i in doc["items"]}}, None

    def _edges_in_area(
        self, roads: Roads, area: FocusArea
    ) -> list[tuple[EdgeFeature, Position, float]]:
        found = []
        for edge in roads.edges:
            if not edge.properties.allows_vehicles:
                continue  # paths and footways carry no simulated traffic
            positions = _positions(edge)
            if not any(area.contains(p) for p in positions):
                continue
            mid = _midpoint(positions)
            found.append((edge, mid, min(distance_m(area.center, p) for p in positions)))
        return found

    def _edge_row(
        self, edge: EdgeFeature, mid: Position, distance: float, metrics: dict[str, Any] | None
    ) -> dict[str, Any]:
        p = edge.properties
        row: dict[str, Any] = {
            "edgeId": edge.id,
            "fromJunctionId": p.from_junction_id,
            "toJunctionId": p.to_junction_id,
            "laneCount": p.lane_count,
            "speedKmh": round(p.speed_mps * 3.6, 1),
            "position": rounded(mid),
            "distanceFromCenterM": round(distance),
        }
        if p.name is not None:
            row["name"] = p.name
        if metrics is not None:
            item = metrics["byEdge"].get(edge.id)
            if item is None:
                row.update(congestionClass=NO_DATA)
            else:
                occupancy = float(item["occupancyPercent"])
                row.update(
                    congestionClass=congestion_class(occupancy),
                    occupancyPercent=round(occupancy, 2),
                    meanWaitingTimeSeconds=round(float(item["meanWaitingTimeSeconds"]), 1),
                )
        return row

    def _junctions_in_area(self, roads: Roads, area: FocusArea, revision: str) -> dict[str, Any]:
        ends: dict[str, list[int]] = {}
        for edge in roads.edges:
            ends.setdefault(edge.properties.from_junction_id, [0, 0])[1] += 1
            ends.setdefault(edge.properties.to_junction_id, [0, 0])[0] += 1
        found = []
        for junction in roads.junctions:
            position = valid_position(junction.geometry.coordinates if junction.geometry else None)
            if position is None or not area.contains(position):
                continue
            found.append((distance_m(area.center, position), junction, position))
        found.sort(key=lambda t: (not t[1].properties.signalized, t[0]))
        items = []
        for distance, junction, position in found:
            if len(items) >= MAX_FOCUS_JUNCTIONS:
                break
            if not self._citations.cite_junction(junction.id, revision):
                continue
            incoming, outgoing = ends.get(junction.id, [0, 0])
            items.append(
                {
                    "junctionId": junction.id,
                    "signalized": junction.properties.signalized,
                    "incomingEdgeCount": incoming,
                    "outgoingEdgeCount": outgoing,
                    "position": rounded(position),
                    "distanceFromCenterM": round(distance),
                }
            )
        signalized = sum(1 for _, j, _ in found if j.properties.signalized)
        return {"total": len(found), "signalized": signalized, "items": items}

    # ------------------------------------------------------------------ find_streets
    def find_streets(self, args: Mapping[str, Any]) -> dict[str, Any]:
        query = args.get("name")
        if not isinstance(query, str) or not query.strip() or len(query) > MAX_QUERY_CHARS:
            raise ToolError(dict(INVALID))
        roads = self._roads()
        if roads is None:
            return dict(NO_NETWORK_REVISION)
        revision = roads.network_revision_id
        groups: dict[str, list[tuple[EdgeFeature, Position]]] = {}
        for edge in roads.edges:
            name = edge.properties.name
            positions = _positions(edge)
            if name is None or not positions or not name_matches(query, name):
                continue
            groups.setdefault(name, []).append((edge, _midpoint(positions)))
        center = self._scope.center
        ordered = sorted(
            groups.items(),
            key=lambda kv: (
                min(distance_m(center, p) for _, p in kv[1]) if center is not None else 0.0,
                kv[0],
            ),
        )
        matches = []
        for name, members in ordered:
            if len(matches) >= MAX_STREET_GROUPS:
                break
            members.sort(key=lambda m: distance_m(center, m[1]) if center is not None else 0.0)
            entry = self._street_entry(name, members, revision, center)
            if entry is not None:
                matches.append(entry)
        return {
            "networkRevisionId": revision,
            "matchingStreetNames": len(groups),
            "matchingRoadSegments": sum(len(m) for m in groups.values()),
            "streets": matches,
            "streetsListed": len(matches),
            "note": LANDMARK_NOTE,
        }

    def _street_entry(
        self,
        name: str,
        members: list[tuple[EdgeFeature, Position]],
        revision: str,
        center: Position | None,
    ) -> dict[str, Any] | None:
        edges: list[dict[str, Any]] = []
        junction_ids: list[str] = []
        for edge, mid in members:
            if len(edges) >= MAX_EDGES_PER_STREET:
                break
            if not self._citations.cite_edge(edge.id, revision):
                continue
            edges.append(
                {
                    "edgeId": edge.id,
                    "laneCount": edge.properties.lane_count,
                    "position": rounded(mid),
                }
            )
            end = edge.properties.to_junction_id
            if not junction_ids and self._citations.cite_junction(end, revision):
                junction_ids.append(end)
        if not edges:
            return None
        lon = sum(p[0] for _, p in members) / len(members)
        lat = sum(p[1] for _, p in members) / len(members)
        entry: dict[str, Any] = {
            "name": name,
            "roadSegmentCount": len(members),
            "centerPosition": rounded((lon, lat)),
            "sampleRoadSegments": edges,
            "junctionIds": junction_ids,
        }
        if center is not None:
            entry["distanceFromFocusCenterM"] = round(distance_m(center, (lon, lat)))
        return entry
