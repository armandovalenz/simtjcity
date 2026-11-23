import json
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep import transit_display as td

VERSION = "transit-catalog-0123456789ab"
PROV = {"attribution": "Ruta 664"}


def _fc(features):
    return {"type": "FeatureCollection", "features": features}


def _write(tmp_path: Path, line=None):
    imp, cat = tmp_path / "imp", tmp_path / VERSION
    imp.mkdir()
    cat.mkdir()
    line = line or [[-117.0123456789, 32.5], [-117.01, 32.51]]
    (imp / "routes.matched.geojson").write_text(
        json.dumps(
            _fc(
                [
                    {
                        "type": "Feature",
                        "properties": {
                            "routeId": "r1",
                            "name": "x",
                            "metrics": {"tier": "good", "matchedRatio": 0.99},
                            "chains": [1],
                        },
                        "geometry": {"type": "MultiLineString", "coordinates": [line]},
                    }
                ]
            )
        )
    )
    (imp / "routes.geojson").write_text(
        json.dumps(
            _fc(
                [
                    {
                        "type": "Feature",
                        "properties": {
                            "routeId": "r1",
                            "name": "R1",
                            "operator": "Op",
                            "mode": "bus",
                            "fareText": "f",
                            "scheduleText": "s",
                            "stops": [],
                            "provenance": PROV,
                        },
                        "geometry": {"type": "LineString", "coordinates": line},
                    }
                ]
            )
        )
    )
    (imp / "terminals.geojson").write_text(
        json.dumps(
            _fc(
                [
                    {
                        "type": "Feature",
                        "properties": {
                            "terminalId": "t1",
                            "name": "T",
                            "operator": "Op",
                            "centroid": [0, 0],
                        },
                        "geometry": {
                            "type": "Polygon",
                            "coordinates": [
                                [[-117.0, 32.5], [-117.01, 32.5], [-117.0, 32.51], [-117.0, 32.5]]
                            ],
                        },
                    }
                ]
            )
        )
    )
    (cat / "terminals.json").write_text(
        json.dumps({"terminals": [{"terminalId": "t1", "kind": "BASE"}]})
    )
    (cat / "manifest.json").write_text(
        json.dumps({"catalogVersion": VERSION, "license": {"redistribution": "NOT_CLEARED"}})
    )
    return imp, cat


def test_build_writes_slim_deterministic_output(tmp_path):
    imp, cat = _write(tmp_path)
    files = td.build(imp, cat)
    routes = json.loads((cat / "display" / "routes.geojson").read_bytes())
    assert routes["catalogVersion"] == VERSION
    assert routes["license"] == {"redistribution": "NOT_CLEARED"}
    assert "Ruta 664" in routes["attribution"] and "OpenStreetMap" in routes["attribution"]
    props = routes["features"][0]["properties"]
    assert props == {
        "routeId": "r1",
        "name": "R1",
        "operator": "Op",
        "mode": "bus",
        "fareText": "f",
        "scheduleText": "s",
        "tier": "good",
        "matchedRatio": 0.99,
    }
    assert routes["features"][0]["geometry"]["coordinates"][0][0] == [-117.012346, 32.5]
    terms = json.loads((cat / "display" / "terminals.geojson").read_bytes())
    assert terms["features"][0]["properties"] == {
        "terminalId": "t1",
        "name": "T",
        "operator": "Op",
        "kind": "BASE",
    }
    before = (cat / "display" / "routes.geojson").read_bytes()
    td.build(imp, cat)
    assert (cat / "display" / "routes.geojson").read_bytes() == before
    assert files["routes.geojson"]["checksum"] == td._sha256(before)


@pytest.mark.parametrize(
    "bad", [[[32.5, -117.0], [32.51, -117.01]], [[float("nan"), 32.5], [-117.0, 32.5]]]
)
def test_rejects_swapped_or_non_finite(tmp_path, bad):
    imp, cat = _write(tmp_path, bad)
    with pytest.raises(td.DisplayError):
        td.build(imp, cat)


def test_cli_returns_1_on_missing_input(tmp_path):
    assert td.main(["--import-dir", str(tmp_path), "--catalog-dir", str(tmp_path / VERSION)]) == 1


@given(st.floats(-117.2, -116.0), st.floats(32.2, 32.65))
def test_rounding_property(lon, lat):
    out = td._round_position([lon, lat], "p", td.DEFAULT_BBOX)
    assert abs(out[0] - lon) <= 5e-7 + 1e-12 and abs(out[1] - lat) <= 5e-7 + 1e-12
