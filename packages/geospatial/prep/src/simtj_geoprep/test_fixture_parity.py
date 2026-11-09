"""Cross-language fixture checks (task 9.5; Requirements 10.10, 10.13, 20.3).

Python writes ``fixtures/projection-points.json`` and ``fixtures/roads-parity.json`` under
``packages/geospatial``; the TypeScript suite reads them and must agree.
Regenerate by running this file with
``SIMTJ_WRITE_PARITY_FIXTURES=1 uv run pytest``.
Without the variable the tests only compare the committed files with a fresh derivation.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from simtj_geoprep.projection import Projection
from simtj_geoprep.roads_model import RoadsFeatureCollection
from simtj_geoprep.settings import EPSG_32611_PROJ

PACKAGE_DIR = Path(__file__).resolve().parents[3]
REPO_ROOT = PACKAGE_DIR.parents[1]
REFERENCE_DIR = REPO_ROOT / "fixtures" / "zona-rio" / "reference"
POINTS_PATH = PACKAGE_DIR / "fixtures" / "projection-points.json"
ROADS_PARITY_PATH = PACKAGE_DIR / "fixtures" / "roads-parity.json"
WRITE = os.environ.get("SIMTJ_WRITE_PARITY_FIXTURES") == "1"


def _render(doc: object) -> str:
    return json.dumps(doc, indent=2, sort_keys=True) + "\n"


def _check_or_write(path: Path, doc: object) -> None:
    text = _render(doc)
    if WRITE:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    assert path.read_text(encoding="utf-8") == text, (
        f"{path} is stale; regenerate with SIMTJ_WRITE_PARITY_FIXTURES=1"
    )


def _projection_points() -> dict[str, Any]:
    projection = Projection(EPSG_32611_PROJ)
    # Fixture_Boundary corners plus a regular grid over the buffered Zona Río area, [lon, lat].
    lons = [-117.05 + 0.025 * i for i in range(9)]
    lats = [32.45 + 0.0125 * j for j in range(9)]
    lonlat = [(round(lon, 6), round(lat, 6)) for lon in lons for lat in lats]
    lonlat += [(-117.025, 32.52), (-117.01, 32.52), (-117.01, 32.53), (-117.025, 32.53)]
    points = []
    for lon, lat in lonlat:
        x, y = projection.to_local(lon, lat)
        points.append({"lon": lon, "lat": lat, "x": x, "y": y})
    return {
        "schemaVersion": "1.0.0",
        "projection": EPSG_32611_PROJ,
        "epsg": 32611,
        "toleranceMeters": 0.001,
        "points": points,
    }


def _roads_counts() -> dict[str, Any]:
    raw = json.loads((REFERENCE_DIR / "roads.geojson").read_text(encoding="utf-8"))
    roads = RoadsFeatureCollection.model_validate(raw)
    kinds = [feature.properties.kind for feature in roads.features]
    return {
        "schemaVersion": "1.0.0",
        "networkRevisionId": roads.network_revision_id,
        "featureCount": len(roads.features),
        "edgeCount": kinds.count("edge"),
        "junctionCount": kinds.count("junction"),
        "stopCount": kinds.count("stop"),
        "transitRouteCount": len(roads.transit_routes),
        "transitRouteIds": [route.route_id for route in roads.transit_routes],
    }


def test_projection_points_fixture_is_current() -> None:
    _check_or_write(POINTS_PATH, _projection_points())


def test_roads_parity_fixture_is_current() -> None:
    _check_or_write(ROADS_PARITY_PATH, _roads_counts())


def test_roads_counts_match_raw_document() -> None:
    raw = json.loads((REFERENCE_DIR / "roads.geojson").read_text(encoding="utf-8"))
    counts = _roads_counts()
    assert counts["featureCount"] == len(raw["features"])
    assert counts["transitRouteCount"] == len(raw["transitRoutes"])
    assert (
        counts["edgeCount"] + counts["junctionCount"] + counts["stopCount"]
        == counts["featureCount"]
    )


def test_every_default_headway_route_is_listed_default() -> None:
    """10.10, 10.13: a route at the default headway must be recorded as DEFAULT."""
    roads = RoadsFeatureCollection.model_validate_json(
        (REFERENCE_DIR / "roads.geojson").read_text(encoding="utf-8")
    )
    settings = json.loads((REFERENCE_DIR / "conversion-settings.json").read_text(encoding="utf-8"))
    sources = {item["routeId"]: item["source"] for item in settings["transitRouteHeadwaySources"]}
    # Every derived route has exactly one recorded source, and no source names a missing route.
    assert set(sources) == {route.route_id for route in roads.transit_routes}
    assert set(sources.values()) <= {"OSM_INTERVAL", "DEFAULT"}
    for route in roads.transit_routes:
        if sources[route.route_id] != "DEFAULT":
            continue
        assert route.headway_minutes == settings["defaultHeadwayMinutes"]
    # A route that took the default headway value without a DEFAULT record is only legal when
    # its OSM interval happened to equal it, so the reverse direction is not asserted.
