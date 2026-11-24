"""Pydantic v2 mirror of ``RoadsFeatureCollectionSchema`` and ``BaseTransitRouteSchema`` (GP-25).

X-06 (local, minimal): ``data-contracts`` has no ``roads.geojson`` contract. The TypeScript
source of truth is ``@simtj/geospatial`` ``roads.ts``; this mirror follows the design's
"Data Models" section. Wire names are camelCase, unknown fields are rejected.
"""

from __future__ import annotations

import math
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

from .transit import MAX_HEADWAY_MINUTES, MAX_NAME_LENGTH, MAX_STOPS_PER_ROUTE

# Bounds mirror ``@simtj/contracts`` ``constants/bounds.ts`` (TS is the source of truth).
MAX_SUMO_ID_LENGTH = 128
MAX_SIGNAL_PHASE_SECONDS = 300
MAX_PHASES_PER_SIGNAL = 32
MAX_INDEX_EDGES = 50_000
MAX_INDEX_JUNCTIONS = 50_000
MAX_INDEX_TRANSIT_STOPS = 5_000
MAX_INDEX_TRANSIT_ROUTES = 1_000
MAX_ROADS_FEATURES = MAX_INDEX_EDGES + MAX_INDEX_JUNCTIONS + MAX_INDEX_TRANSIT_STOPS
MAX_VERSION_STRING_LENGTH = 32
MAX_SAFE_INTEGER = 9_007_199_254_740_991  # z.int() upper bound

# SUMO_ID_PATTERN: printable ASCII 0x21-0x7E except "/" (0x2F).
SUMO_ID_PATTERN = r"^[!-.0-~]{1,128}$"
NonEmptyId = Annotated[
    str, Field(min_length=1, max_length=MAX_SUMO_ID_LENGTH, pattern=SUMO_ID_PATTERN)
]
NETWORK_REVISION_PATTERN = r"^net-[a-z0-9][a-z0-9-]{0,47}$"
# Reader of 1.0.x and 1.1.x. 1.1.0 (DC-48) adds catalog base routes (``catalog-route-<id>``).
SCHEMA_VERSION_PATTERN = r"^1\.(0|1)\.(0|[1-9][0-9]*)$"
# Mirrors ``BASE_ROUTE_ID_PATTERN`` of ``@simtj/contracts``: an OSM relation route or a catalog
# route (``CATALOG_BASE_ROUTE_ID_PATTERN``), the latter from roads schema 1.1.0.
BASE_TRANSIT_ROUTE_ID_PATTERN = (
    r"^(osm-route-[0-9]{1,18}|catalog-route-[A-Za-z0-9][A-Za-z0-9_-]{0,63})$"
)


class _Strict(BaseModel):
    model_config = ConfigDict(
        extra="forbid", alias_generator=to_camel, populate_by_name=True, frozen=True
    )


Position = tuple[float, float]  # [longitude, latitude], WGS84


def _check_position(pos: Position) -> Position:
    lon, lat = pos
    if not (math.isfinite(lon) and math.isfinite(lat)):
        raise ValueError("position must be finite")
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        raise ValueError("position must be [longitude, latitude] within WGS84 range")
    return pos


class PointGeometry(_Strict):
    type: Literal["Point"]
    coordinates: Position

    _check = field_validator("coordinates")(_check_position)


class LineStringGeometry(_Strict):
    type: Literal["LineString"]
    coordinates: Annotated[list[Position], Field(min_length=2)]

    @field_validator("coordinates")
    @classmethod
    def _check_all(cls, value: list[Position]) -> list[Position]:
        for pos in value:
            _check_position(pos)
        return value


class SignalPhase(_Strict):
    phase_id: NonEmptyId
    duration_seconds: Annotated[
        float, Field(gt=0, le=MAX_SIGNAL_PHASE_SECONDS, allow_inf_nan=False)
    ]


class EdgeProperties(_Strict):
    kind: Literal["edge"]
    from_junction_id: NonEmptyId
    to_junction_id: NonEmptyId
    lane_count: Annotated[int, Field(ge=1, le=MAX_SAFE_INTEGER)]
    allows_vehicles: bool
    allows_bus: bool
    in_study_area: bool
    speed_mps: Annotated[float, Field(ge=0, allow_inf_nan=False)]
    name: Annotated[str, Field(min_length=1, max_length=MAX_NAME_LENGTH)] | None = None


class JunctionProperties(_Strict):
    kind: Literal["junction"]
    signalized: bool
    signal_phases: Annotated[list[SignalPhase], Field(max_length=MAX_PHASES_PER_SIGNAL)] | None = (
        None
    )


class StopProperties(_Strict):
    kind: Literal["stop"]
    edge_id: NonEmptyId


class EdgeFeature(_Strict):
    type: Literal["Feature"]
    id: NonEmptyId
    geometry: LineStringGeometry
    properties: EdgeProperties


class JunctionFeature(_Strict):
    type: Literal["Feature"]
    id: NonEmptyId
    geometry: PointGeometry
    properties: JunctionProperties


class StopFeature(_Strict):
    type: Literal["Feature"]
    id: NonEmptyId
    geometry: PointGeometry
    properties: StopProperties


RoadsFeature = EdgeFeature | JunctionFeature | StopFeature


class BaseTransitRoute(_Strict):
    route_id: Annotated[str, Field(pattern=BASE_TRANSIT_ROUTE_ID_PATTERN)]
    name: Annotated[str, Field(min_length=1, max_length=MAX_NAME_LENGTH)] | None = None
    stop_ids: Annotated[list[NonEmptyId], Field(min_length=2, max_length=MAX_STOPS_PER_ROUTE)]
    headway_minutes: Annotated[int, Field(ge=1, le=MAX_HEADWAY_MINUTES, strict=True)]

    @field_validator("stop_ids")
    @classmethod
    def _unique(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("stopIds must be unique")
        return value


class RoadsFeatureCollection(_Strict):
    type: Literal["FeatureCollection"]
    schema_version: Annotated[
        str, Field(max_length=MAX_VERSION_STRING_LENGTH, pattern=SCHEMA_VERSION_PATTERN)
    ]
    network_revision_id: Annotated[str, Field(pattern=NETWORK_REVISION_PATTERN)]
    transit_routes: Annotated[list[BaseTransitRoute], Field(max_length=MAX_INDEX_TRANSIT_ROUTES)]
    features: Annotated[list[RoadsFeature], Field(max_length=MAX_ROADS_FEATURES)]

    @field_validator("transit_routes")
    @classmethod
    def _sorted_unique(cls, value: list[BaseTransitRoute]) -> list[BaseTransitRoute]:
        ids = [r.route_id for r in value]
        if ids != sorted(set(ids)):
            raise ValueError("transitRoutes must be sorted by routeId with no duplicates")
        return value
