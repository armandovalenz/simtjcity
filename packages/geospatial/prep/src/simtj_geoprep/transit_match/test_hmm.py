"""Map matching examples on synthetic networks (invented geometry, no network access)."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from simtj_geoprep.errors import GeoValidationError
from simtj_geoprep.transit_match.fakes import grid_ways, grid_xy, origin_xy, route_feature, way
from simtj_geoprep.transit_match.hmm import chain_offsets, chain_polyline, match_line
from simtj_geoprep.transit_match.params import MatchParams, QualityThresholds, quality_tier
from simtj_geoprep.transit_match.pipeline import match_route, read_routes
from simtj_geoprep.transit_match.road_graph import build_road_graph

PARAMS = MatchParams()
OSM = {"source": "osm", "license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors"}


def _line(*pts: tuple[float, float]) -> np.ndarray:
    return np.array(pts, dtype=float)


def test_happy_path_line_offset_from_a_two_way_street_snaps_onto_it() -> None:
    graph, _ = build_road_graph(grid_ways(5, 5))
    ox, oy = origin_xy()
    drawn = _line((ox + 10, oy + 100 + 15), (ox + 390, oy + 100 + 15))  # 15 m north of row 1
    chosen, result, _ = match_line(graph, drawn, PARAMS)
    assert chosen == "as_drawn"
    assert result.breaks == 0 and result.gaps == []
    assert result.matched_ratio == pytest.approx(1.0)
    poly = chain_polyline(graph, result.chains[0])
    assert np.allclose(poly[:, 1], oy + 100, atol=0.05)  # on the street, not on the drawing
    offsets = chain_offsets(result, graph)
    assert float(np.mean(offsets)) == pytest.approx(15.0, abs=0.5)
    ways = {t.arc for t in result.chains[0].traversals}
    assert {int(graph.way_id[a]) for a in ways} == {10_001}


def test_one_way_street_drawn_against_traffic_is_matched_reversed_not_invented() -> None:
    graph, _ = build_road_graph(grid_ways(5, 1, oneway_rows={0}))  # row 0 is one-way eastbound
    ox, oy = origin_xy()
    drawn = _line((ox + 390, oy + 5), (ox + 10, oy + 5))  # drawn westbound
    chosen, result, both = match_line(graph, drawn, PARAMS)
    wrong_way = both["as_drawn"]
    # No road is invented for the wrong direction: nothing is matched, and the cause is named.
    assert wrong_way.matched_ratio == 0.0 and wrong_way.chains == []
    assert [g.cause for g in wrong_way.gaps] == ["oneway"]
    assert both["reversed"].breaks == 0
    assert float(np.mean(chain_offsets(both["reversed"], graph))) == pytest.approx(5.0, abs=0.5)
    assert chosen == "reversed"
    assert result.matched_ratio == pytest.approx(1.0)
    # The reported cause of the as-drawn failure is the one-way rule, not a missing road.
    assert "oneway" in both["as_drawn"].break_causes.values()


def test_bus_exemption_allows_contraflow_and_it_is_counted() -> None:
    ways = grid_ways(5, 1, oneway_rows={0})
    ways[0]["tags"]["oneway:bus"] = "no"
    graph, _ = build_road_graph(ways)
    ox, oy = origin_xy()
    drawn = _line((ox + 390, oy + 5), (ox + 10, oy + 5))
    feature = match_route(graph, route_feature(drawn), drawn, PARAMS, QualityThresholds(), OSM)
    props = feature["properties"]
    assert props["metrics"]["breaks"] == 0
    assert props["metrics"]["contraflowExemptM"] > 0
    assert props["metrics"]["onewayViolations"] == 0


def test_missing_road_splits_the_match_and_never_draws_a_bridge() -> None:
    ox, oy = origin_xy()
    ways = [
        way(1, [1, 2], [(ox, oy), (ox + 400, oy)]),
        way(2, [3, 4], [(ox + 900, oy), (ox + 1300, oy)]),  # 500 m with no road in between
    ]
    graph, _ = build_road_graph(ways)
    drawn = _line((ox, oy), (ox + 1300, oy))
    feature = match_route(graph, route_feature(drawn), drawn, PARAMS, QualityThresholds(), OSM)
    assert feature["geometry"]["type"] == "MultiLineString"
    assert len(feature["geometry"]["coordinates"]) == 2
    props = feature["properties"]
    interior = [g for g in props["gaps"] if g["kind"] == "interior"]
    assert len(interior) == 1 and interior[0]["cause"] == "no_candidate"
    # 500 m without road minus the 70 m candidate radius on each side, within sample spacing.
    assert 330 <= interior[0]["lengthM"] <= 450
    assert props["metrics"]["breaks"] == 1
    assert props["metrics"]["tier"] == "review"
    assert props["returnTripMatched"] is False


def test_route_with_no_nearby_road_fails_with_empty_geometry() -> None:
    graph, _ = build_road_graph(grid_ways(3, 3))
    x, y = grid_xy(0, 0)
    drawn = _line((x + 5000, y), (x + 5600, y))
    feature = match_route(graph, route_feature(drawn), drawn, PARAMS, QualityThresholds(), OSM)
    assert feature["properties"]["metrics"]["tier"] == "failed"
    assert feature["geometry"]["coordinates"] == []
    assert feature["properties"]["metrics"]["p95OffsetM"] is None


def test_output_carries_both_provenances_and_wgs84_lon_lat_order() -> None:
    graph, _ = build_road_graph(grid_ways(5, 5))
    ox, oy = origin_xy()
    drawn = _line((ox + 10, oy + 100), (ox + 390, oy + 100))
    feature = match_route(graph, route_feature(drawn), drawn, PARAMS, QualityThresholds(), OSM)
    prov = feature["properties"]["provenance"]
    assert prov["drawnRoute"]["source"] == "synthetic-test"
    assert prov["roadNetwork"]["license"] == "ODbL-1.0"
    lon, lat = feature["geometry"]["coordinates"][0]
    assert -118 < lon < -116 and 32 < lat < 33  # [lon, lat], not [lat, lon]


def test_swapped_coordinates_are_rejected_with_a_path() -> None:
    doc = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {},
                "geometry": {"type": "LineString", "coordinates": [[32.5, -117.0], [32.6, -117.1]]},
            }
        ],
    }
    with pytest.raises(GeoValidationError) as error:
        read_routes(doc)
    assert error.value.path == "/features/0"
    assert error.value.code == "VALIDATION_ERROR"


def test_quality_tier_thresholds() -> None:
    t = QualityThresholds()
    assert quality_tier(0.99, 0, 20.0, t) == "good"
    assert quality_tier(0.99, 3, 20.0, t) == "review"
    assert quality_tier(0.99, 0, 80.0, t) == "review"
    assert quality_tier(0.49, 0, 20.0, t) == "failed"
    assert quality_tier(0.0, 0, None, t) == "failed"


def test_params_validation() -> None:
    with pytest.raises(GeoValidationError):
        MatchParams(sigma_m=0).validate()
    with pytest.raises(GeoValidationError):
        MatchParams(max_candidates=0).validate()


def test_output_is_json_serializable(tmp_path: Path) -> None:
    graph, _ = build_road_graph(grid_ways(5, 5))
    ox, oy = origin_xy()
    drawn = _line((ox + 10, oy + 100), (ox + 390, oy + 100))
    feature = match_route(graph, route_feature(drawn), drawn, PARAMS, QualityThresholds(), OSM)
    (tmp_path / "f.json").write_text(json.dumps(feature), encoding="utf-8")


def test_regression_jitter_backtracks_accumulating_past_tolerance_do_not_break_the_path() -> None:
    """Shrunk Hypothesis counterexample: each step back is within tolerance, their sum is not."""
    graph, _ = build_road_graph(grid_ways(5, 5, oneway_rows={1}, oneway_cols={0, 4}))
    drawn = np.array(
        [
            [497482.44874506, 3598076.53833599],
            [497569.44874506, 3598076.53833599],
            [497582.44874506, 3598178.53833599],
            [497582.44874506, 3598276.53833599],
        ]
    )
    _, result, _ = match_line(graph, drawn, PARAMS)
    assert result.matched_ratio >= 0.0
