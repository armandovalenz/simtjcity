"""``original/routes.geojson`` (DC-48): the hand-drawn lines with their original coordinates.

Inputs are SYNTHETIC; no Ruta 664 data is in git.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep.transit_catalog import original as og
from simtj_geoprep.transit_catalog.run import main as run_main
from simtj_geoprep.transit_display import DisplayError

CATALOG = "transit-catalog-0123456789ab"
PROVENANCE = {
    "attribution": 'Ruta 664 (https://ruta664.wordpress.com/), mapa "X" en Google My Maps',
    "note": "data may be outdated",
    "retrievedAt": "2026-11-23T03:56:51.279Z",
}


def _drawn(*routes: tuple[str, list[list[float]]]) -> dict[str, Any]:
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "routeId": rid,
                    "name": f"R {rid}",
                    "operator": "Op",
                    "mode": "bus",
                    "fareText": "Tarifa",
                    "scheduleText": "5am",
                    "stops": [],
                    "provenance": PROVENANCE,
                },
                "geometry": {"type": "LineString", "coordinates": coords},
            }
            for rid, coords in routes
        ],
    }


def _routes_json(*ids: str, reversed_ids: tuple[str, ...] = ()) -> dict[str, Any]:
    return {
        "routes": [
            {"catalogRouteId": i, "orientation": "reversed" if i in reversed_ids else "as_drawn"}
            for i in ids
        ]
    }


MANIFEST = {
    "catalogVersion": CATALOG,
    "license": {
        "drawnRoutes": "not stated",
        "osmDerived": "ODbL-1.0",
        "redistribution": "NOT_CLEARED",
    },
}
LINE = [[-117.0123456789, 32.5123456789], [-117.02, 32.52], [-117.03, 32.53]]


def test_original_keeps_coordinates_rounded_to_seven_decimals() -> None:
    doc = og.build_original_routes(_drawn(("r1", LINE)), MANIFEST, _routes_json("r1"))
    feature = doc["features"][0]
    assert feature["geometry"]["type"] == "LineString"
    assert feature["geometry"]["coordinates"][0] == [-117.0123457, 32.5123457]
    assert feature["properties"] == {
        "catalogRouteId": "r1",
        "name": "R r1",
        "operator": "Op",
        "mode": "bus",
        "fareText": "Tarifa",
        "scheduleText": "5am",
        "orientation": "as_drawn",
    }
    assert doc["catalogVersion"] == CATALOG
    assert "Ruta 664" in doc["attribution"] and "data may be outdated" in doc["attribution"]
    assert doc["license"]["redistribution"] == "NOT_CLEARED"
    assert doc["retrievedAt"] == "2026-11-23T03:56:51.279Z"


def test_orientation_comes_from_the_catalog() -> None:
    doc = og.build_original_routes(
        _drawn(("r1", LINE), ("r2", LINE)), MANIFEST, _routes_json("r1", "r2", reversed_ids=("r2",))
    )
    assert [f["properties"]["orientation"] for f in doc["features"]] == ["as_drawn", "reversed"]


def test_duplicate_positions_after_rounding_are_dropped() -> None:
    line = [[-117.01, 32.51], [-117.010000001, 32.510000001], [-117.02, 32.52]]
    doc = og.build_original_routes(_drawn(("r1", line)), MANIFEST, _routes_json("r1"))
    assert doc["features"][0]["geometry"]["coordinates"] == [[-117.01, 32.51], [-117.02, 32.52]]


@pytest.mark.parametrize(
    ("line", "reason"),
    [
        ([[-117.01, 32.51], [-117.010000001, 32.510000001]], "fewer than 2 distinct"),
        ([[32.51, -117.01], [32.52, -117.02]], "outside the expected area"),  # lat/lon swapped
        ([[-117.01, float("nan")], [-117.02, 32.52]], "non-finite"),
        ([[-117.01], [-117.02, 32.52]], "not \\[longitude, latitude\\]"),
    ],
)
def test_original_rejects_a_bad_line(line: list[list[float]], reason: str) -> None:
    with pytest.raises(DisplayError, match=reason):
        og.build_original_routes(_drawn(("r1", line)), MANIFEST, _routes_json("r1"))


def test_original_rejects_inconsistent_catalogs() -> None:
    with pytest.raises(DisplayError, match="not in the catalog"):
        og.build_original_routes(_drawn(("r1", LINE)), MANIFEST, _routes_json("r2"))
    with pytest.raises(DisplayError, match="missing from the drawn"):
        og.build_original_routes(_drawn(("r1", LINE)), MANIFEST, _routes_json("r1", "r2"))
    with pytest.raises(DisplayError, match="duplicate"):
        og.build_original_routes(_drawn(("r1", LINE), ("r1", LINE)), MANIFEST, _routes_json("r1"))
    with pytest.raises(DisplayError, match="not a valid catalogRouteId"):
        og.build_original_routes(_drawn(("bad id", LINE)), MANIFEST, _routes_json("bad id"))
    with pytest.raises(DisplayError, match="no valid catalogVersion"):
        og.build_original_routes(
            _drawn(("r1", LINE)), {"catalogVersion": "latest"}, _routes_json("r1")
        )
    with pytest.raises(DisplayError, match="orientation"):
        bad = _routes_json("r1")
        bad["routes"][0]["orientation"] = "sideways"
        og.build_original_routes(_drawn(("r1", LINE)), MANIFEST, bad)


@given(
    lines=st.dictionaries(
        st.from_regex(r"[A-Za-z0-9][A-Za-z0-9_-]{0,20}", fullmatch=True),
        st.lists(
            st.tuples(
                st.floats(min_value=-117.1, max_value=-116.9),
                st.floats(min_value=32.4, max_value=32.6),
            ),
            min_size=2,
            max_size=8,
            unique=True,
        ),
        min_size=1,
        max_size=5,
    )
)
def test_property_original_is_sorted_rounded_and_independent_of_input_order(
    lines: dict[str, list[tuple[float, float]]],
) -> None:
    """Property (DC-48 original routes; no spec Property number yet). Validates: DC-48.
    FOR ALL route sets: features are sorted by catalogRouteId, every coordinate has at most 7
    decimals, consecutive positions differ, and reordering the input gives identical bytes."""
    items = [(rid, [list(p) for p in pts]) for rid, pts in lines.items()]
    manifest_routes = _routes_json(*lines)
    try:
        forward = og.build_original_routes(_drawn(*items), MANIFEST, manifest_routes)
        backward = og.build_original_routes(_drawn(*reversed(items)), MANIFEST, manifest_routes)
    except DisplayError:
        return  # fewer than 2 distinct positions after rounding is a documented rejection
    assert og.serialize(forward) == og.serialize(backward)
    ids = [f["properties"]["catalogRouteId"] for f in forward["features"]]
    assert ids == sorted(ids)
    for feature in forward["features"]:
        coords = feature["geometry"]["coordinates"]
        assert all(round(v, 7) == v for pos in coords for v in pos)
        assert all(a != b for a, b in zip(coords, coords[1:], strict=False))


def _catalog_dir(tmp_path: Path) -> tuple[Path, Path]:
    catalog = tmp_path / CATALOG
    catalog.mkdir()
    (catalog / "manifest.json").write_text(json.dumps(MANIFEST))
    (catalog / "routes.json").write_text(json.dumps(_routes_json("r1")))
    imports = tmp_path / "import"
    imports.mkdir()
    (imports / "routes.geojson").write_text(json.dumps(_drawn(("r1", LINE))))
    return catalog, imports


def test_write_is_idempotent_and_never_overwrites(tmp_path: Path) -> None:
    catalog, imports = _catalog_dir(tmp_path)
    first = og.write_original(catalog, imports)
    assert first["created"] and first["routes"] == 1
    written = (catalog / "original" / "routes.geojson").read_bytes()
    assert first["checksum"] == og.sha256_of(written) and first["bytes"] == len(written)
    checks = json.loads((catalog / "original" / "checksums.json").read_text())
    assert checks["files"] == [
        {"name": "routes.geojson", "bytes": len(written), "checksum": first["checksum"]}
    ]
    assert og.write_original(catalog, imports)["created"] is False
    # The catalog's own files are never touched.
    assert json.loads((catalog / "manifest.json").read_text()) == MANIFEST
    # A different drawn source under the same catalog version is refused, not overwritten.
    (imports / "routes.geojson").write_text(json.dumps(_drawn(("r1", LINE[:2]))))
    with pytest.raises(DisplayError, match="different content"):
        og.write_original(catalog, imports)
    assert (catalog / "original" / "routes.geojson").read_bytes() == written


def test_cli_original_command(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    catalog, imports = _catalog_dir(tmp_path)
    argv = ["original", "--catalog", str(catalog), "--input-dir", str(imports)]
    assert run_main(argv) == 0
    assert "created" in capsys.readouterr().out
    assert run_main(argv) == 0
    assert "exists (identical)" in capsys.readouterr().out
    (catalog / "manifest.json").write_text(
        json.dumps({**MANIFEST, "catalogVersion": "transit-catalog-ba9876543210"})
    )
    assert run_main(argv) == 2
