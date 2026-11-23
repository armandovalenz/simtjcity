"""Synthetic road networks and drawn lines for tests. Invented geometry, not observed data.

Streets are laid out in metric coordinates (UTM 11N, near the Zona Rio) and converted to WGS84
the same way real Overpass data arrives, so tests go through the real projection code.
"""

from __future__ import annotations

from collections.abc import Collection
from typing import Any

import numpy as np

from simtj_geoprep.transit_match.road_graph import metric_transformers

ORIGIN_LON, ORIGIN_LAT = -117.0300, 32.5200


def origin_xy() -> tuple[float, float]:
    forward, _ = metric_transformers()
    x, y = forward.transform(ORIGIN_LON, ORIGIN_LAT)
    return float(x), float(y)


def _lonlat(points_xy: list[tuple[float, float]]) -> list[dict[str, float]]:
    _, inverse = metric_transformers()
    return [
        {"lat": float(lat), "lon": float(lon)}
        for lon, lat in (inverse.transform(x, y) for x, y in points_xy)
    ]


def way(
    way_id: int,
    node_ids: list[int],
    points_xy: list[tuple[float, float]],
    tags: dict[str, str] | None = None,
) -> dict[str, Any]:
    """An Overpass ``out geom`` way element."""
    return {
        "type": "way",
        "id": way_id,
        "nodes": node_ids,
        "geometry": _lonlat(points_xy),
        "tags": {"highway": "residential", **(tags or {})},
    }


def node_id(col: int, row: int) -> int:
    return 1 + row * 1000 + col


def grid_ways(
    cols: int = 5,
    rows: int = 5,
    spacing: float = 100.0,
    *,
    oneway_rows: Collection[int] = (),
    oneway_cols: Collection[int] = (),
) -> list[dict[str, Any]]:
    """A street grid. Row streets run west to east, column streets south to north.

    ``oneway_rows`` and ``oneway_cols`` make those streets ``oneway=yes`` in node order.
    Coordinates of node (c, r) are ``origin + (c * spacing, r * spacing)``.
    """
    ox, oy = origin_xy()
    ways: list[dict[str, Any]] = []
    for r in range(rows):
        pts = [(ox + c * spacing, oy + r * spacing) for c in range(cols)]
        ids = [node_id(c, r) for c in range(cols)]
        tags = {"oneway": "yes"} if r in oneway_rows else {}
        ways.append(way(10_000 + r, ids, pts, tags))
    for c in range(cols):
        pts = [(ox + c * spacing, oy + r * spacing) for r in range(rows)]
        ids = [node_id(c, r) for r in range(rows)]
        tags = {"oneway": "yes"} if c in oneway_cols else {}
        ways.append(way(20_000 + c, ids, pts, tags))
    return ways


def grid_xy(col: float, row: float, spacing: float = 100.0) -> tuple[float, float]:
    ox, oy = origin_xy()
    return ox + col * spacing, oy + row * spacing


def line_to_lonlat(xy: np.ndarray) -> list[list[float]]:
    _, inverse = metric_transformers()
    lon, lat = inverse.transform(xy[:, 0], xy[:, 1])
    return [[float(a), float(b)] for a, b in zip(lon, lat, strict=True)]


def route_feature(xy: np.ndarray, route_id: str = "kml-test-0-0") -> dict[str, Any]:
    """A drawn-route feature shaped like the transit-import ``routes.geojson`` output."""
    return {
        "type": "Feature",
        "geometry": {"type": "LineString", "coordinates": line_to_lonlat(xy)},
        "properties": {
            "routeId": route_id,
            "name": f"Synthetic {route_id}",
            "ref": None,
            "operator": "Synthetic Operator",
            "mode": "bus",
            "provenance": {"source": "synthetic-test", "license": "none (invented)"},
        },
    }
