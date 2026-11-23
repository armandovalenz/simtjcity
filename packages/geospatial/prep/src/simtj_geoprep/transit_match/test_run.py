"""Boundary test: cached roads + routes file in, matched GeoJSON and reports out. No network."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pytest

from simtj_geoprep.transit_match.fakes import grid_ways, origin_xy, route_feature
from simtj_geoprep.transit_match.overpass_cache import HttpResult, fetch_roads
from simtj_geoprep.transit_match.run import main

BBOX = (-117.2, 32.2, -116.0, 32.65)


def _seed_cache(out: Path) -> None:
    body = json.dumps({"elements": grid_ways(5, 5, oneway_rows={4})}).encode()
    fetch_roads(
        BBOX,
        out,
        http=lambda *_: HttpResult(200, {}, body),
        now=lambda: datetime(2026, 11, 23, tzinfo=UTC),
    )


def _routes(path: Path) -> None:
    ox, oy = origin_xy()
    good = route_feature(np.array([(ox + 10, oy + 115), (ox + 390, oy + 115)]), "r-good")
    far = route_feature(np.array([(ox + 9000, oy), (ox + 9500, oy)]), "r-far")
    far["properties"]["operator"] = "Other Operator"
    path.write_text(json.dumps({"type": "FeatureCollection", "features": [good, far]}))


def test_run_offline_writes_matched_geojson_and_reports(tmp_path: Path) -> None:
    _seed_cache(tmp_path)
    routes = tmp_path / "routes.geojson"
    _routes(routes)
    assert main(["--routes", str(routes), "--out-dir", str(tmp_path), "--offline"]) == 0

    matched = json.loads((tmp_path / "routes.matched.geojson").read_text())
    by_id = {f["properties"]["routeId"]: f for f in matched["features"]}
    assert by_id["r-good"]["properties"]["metrics"]["tier"] == "good"
    assert by_id["r-far"]["properties"]["metrics"]["tier"] == "failed"
    ways = by_id["r-good"]["properties"]["chains"][0]["ways"]
    assert ways[0]["wayId"] == 10_001 and ways[0]["direction"] in {"forward", "backward"}

    report = json.loads((tmp_path / "match-report.json").read_text())
    assert report["totals"]["tierCounts"] == {"good": 1, "review": 0, "failed": 1}
    assert set(report["byOperator"]) == {"Synthetic Operator", "Other Operator"}
    assert report["roadNetwork"]["license"] == "ODbL-1.0"
    assert report["metricCrs"] == "EPSG:32611"
    assert "Other Operator" in (tmp_path / "match-report.md").read_text()


def test_run_offline_without_cache_fails_fast_without_network(tmp_path: Path) -> None:
    routes = tmp_path / "routes.geojson"
    _routes(routes)
    assert main(["--routes", str(routes), "--out-dir", str(tmp_path), "--offline"]) == 3


def test_run_rejects_a_bad_parameter(tmp_path: Path) -> None:
    from simtj_geoprep.errors import GeoValidationError

    _seed_cache(tmp_path)
    routes = tmp_path / "routes.geojson"
    _routes(routes)
    with pytest.raises(GeoValidationError):
        main(["--routes", str(routes), "--out-dir", str(tmp_path), "--offline", "--sigma-m", "-1"])
