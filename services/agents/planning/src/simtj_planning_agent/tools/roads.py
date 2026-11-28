"""Read model of ``roads.geojson`` for the Planning_Tools (shape owned by ``geo-agent``).

The authoritative shape is ``RoadsFeatureCollection`` of ``@simtj/geospatial`` (GP-25) with its
Pydantic mirror ``simtj_geoprep.roads_model``. ``packages/contracts`` has no such contract, and
this runtime must not depend on the geo prep package (it holds shapely/osmium), so this module
parses only the fields the tools read and ignores the rest. Gap recorded in the task report.
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class _Lenient(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class EdgeProps(_Lenient):
    kind: Literal["edge"]
    from_junction_id: str = Field(alias="fromJunctionId")
    to_junction_id: str = Field(alias="toJunctionId")
    lane_count: int = Field(alias="laneCount")
    speed_mps: float = Field(alias="speedMps")
    allows_vehicles: bool = Field(alias="allowsVehicles", default=True)
    allows_bus: bool = Field(alias="allowsBus")
    in_study_area: bool = Field(alias="inStudyArea")
    name: str | None = None


class SignalPhase(_Lenient):
    phase_id: str = Field(alias="phaseId")
    duration_seconds: int = Field(alias="durationSeconds")


class JunctionProps(_Lenient):
    kind: Literal["junction"]
    signalized: bool
    signal_phases: list[SignalPhase] | None = Field(alias="signalPhases", default=None)


class StopProps(_Lenient):
    kind: Literal["stop"]
    edge_id: str = Field(alias="edgeId")


class LineGeometry(_Lenient):
    """The ``LineString`` of an edge: ``[longitude, latitude]`` positions, WGS84."""

    coordinates: list[list[float]] = Field(default_factory=list)


class EdgeFeature(_Lenient):
    id: str
    properties: EdgeProps
    geometry: LineGeometry | None = None


class PointGeometry(_Lenient):
    """The ``Point`` of a junction: one ``[longitude, latitude]`` position, WGS84."""

    coordinates: list[float] = Field(default_factory=list)


class JunctionFeature(_Lenient):
    id: str
    properties: JunctionProps
    geometry: PointGeometry | None = None


class StopFeature(_Lenient):
    id: str
    properties: StopProps


class BaseTransitRoute(_Lenient):
    route_id: str = Field(alias="routeId")
    name: str | None = None
    stop_ids: list[str] = Field(alias="stopIds")
    headway_minutes: int = Field(alias="headwayMinutes")


class Roads(_Lenient):
    """Edges, junctions, stops and transit routes of one network revision."""

    network_revision_id: str = Field(alias="networkRevisionId")
    edges: list[EdgeFeature]
    junctions: list[JunctionFeature]
    stops: list[StopFeature]
    transit_routes: list[BaseTransitRoute] = Field(alias="transitRoutes", default_factory=list)


def parse_roads(document: object) -> Roads:
    """Split a ``roads.geojson`` document by feature ``kind`` (unknown kinds are ignored)."""
    if not isinstance(document, dict):
        raise ValueError("roads document must be an object")
    edges: list[EdgeFeature] = []
    junctions: list[JunctionFeature] = []
    stops: list[StopFeature] = []
    for feature in document.get("features", []):
        kind = (feature.get("properties") or {}).get("kind")
        if kind == "edge":
            edges.append(EdgeFeature.model_validate(feature))
        elif kind == "junction":
            junctions.append(JunctionFeature.model_validate(feature))
        elif kind == "stop":
            stops.append(StopFeature.model_validate(feature))
    return Roads.model_validate(
        {
            "networkRevisionId": document.get("networkRevisionId"),
            "transitRoutes": document.get("transitRoutes", []),
            "edges": edges,
            "junctions": junctions,
            "stops": stops,
        }
    )
