"""Catalog-level terminal association. Synthetic geometry near Tijuana; nothing here is real."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.transit_catalog import run as cli
from simtj_geoprep.transit_catalog.catalog import (
    Catalog,
    CatalogChain,
    CatalogRoute,
    CatalogWay,
    load_catalog,
    write_catalog,
)
from simtj_geoprep.transit_catalog.terminals import (
    AssociationParams,
    associate,
    classify_terminal,
    read_terminals,
    short_terminal_id,
)
from simtj_geoprep.transit_catalog.test_catalog import docs_for, feature

# One east-west way at lat 32.52 from lon -117.020 to -117.010 (~940 m), id 10 (feature() ways
# are 10, 11, 12). 1e-5 deg of latitude is ~1.11 m.
LAT = 32.52
WAY_10 = [(-117.020, LAT), (-117.010, LAT)]


def square(lon: float, lat: float, half: float = 0.0001) -> list[list[float]]:
    ring = [
        [lon - half, lat - half],
        [lon + half, lat - half],
        [lon + half, lat + half],
        [lon - half, lat + half],
    ]
    return [[*ring, ring[0]]]


def terminal_feature(tid: str, name: str, lon: float, lat: float, operator: str = "op", desc=None):
    return {
        "type": "Feature",
        "geometry": {"type": "Polygon", "coordinates": square(lon, lat)},
        "properties": {
            "terminalId": f"kml-map-{tid}",
            "name": name,
            "operator": operator,
            "description": desc,
            "centroid": [lon, lat],
        },
    }


def osm_roads(ways: dict[int, list[tuple[float, float]]]) -> dict:
    return {
        "elements": [
            {"type": "way", "id": wid, "geometry": [{"lon": x, "lat": y} for x, y in pts]}
            for wid, pts in ways.items()
        ]
    }


def one_route_catalog(operator: str = "op") -> Catalog:
    route = CatalogRoute(
        "r1", "R1", None, operator, "bus", "good",
        (CatalogChain(0.0, 940.0, (CatalogWay(10, "forward", 940.0),)),),
    )  # fmt: skip
    return Catalog("transit-catalog-parent", Path("."), {}, (route,), None)


TERMINALS = {
    "type": "FeatureCollection",
    "features": [
        terminal_feature("0-1", "Sitio Uno", -117.015, LAT + 0.0005),  # ~44 m north, same op
        terminal_feature("0-2", "Base Dos", -117.012, LAT + 0.0007, operator="other"),  # ~67 m
        terminal_feature("0-3", "Sitio Lejos", -117.015, LAT + 0.003),  # ~322 m
        terminal_feature("0-4", "ACME S.A. DE C.V", -117.016, LAT, desc="Oficinas Tel: 1"),
        terminal_feature("0-5", "Dirección Municipal de Vialidad y Transporte", -117.017, LAT),
        terminal_feature("0-6", "Sitio\xa0 Tres", -117.019, LAT - 0.0002, desc="Destinos: A, B"),
    ],
}


def test_happy_path_associates_same_operator_and_flags_cross_operator() -> None:
    terms = read_terminals(TERMINALS)
    doc = associate(one_route_catalog(), terms, {10: WAY_10}, AssociationParams(150.0, 80.0))
    (route,) = doc["routes"]
    got = {
        a["terminalId"].rsplit("-", 2)[-2] + "-" + a["terminalId"].rsplit("-", 1)[-1]: a
        for a in route["terminals"]
    }
    assert set(got) == {"0-1", "0-2", "0-6"}  # far one and both offices are not stops
    assert got["0-2"]["crossOperator"] is True and got["0-1"]["crossOperator"] is False
    assert 30 < got["0-1"]["distanceM"] < 50 and got["0-1"]["wayId"] == 10
    # ordered by position along the route (west to east): 0-6, 0-1, 0-2
    assert [a["terminalId"][-3:] for a in route["terminals"]] == ["0-6", "0-1", "0-2"]
    assert route["terminals"][0]["alongRouteM"] < route["terminals"][1]["alongRouteM"]
    excluded = {
        t["name"]: t["exclusionReason"] for t in doc["terminals"] if t["kind"] == "EXCLUDED"
    }
    assert set(excluded.values()) == {"ADMIN_OFFICE"} and len(excluded) == 2
    tres = next(t for t in doc["terminals"] if t["terminalId"].endswith("0-6"))
    assert tres["name"] == "Sitio Tres" and tres["destinationsText"] == "A, B"
    assert doc["unusedBaseTerminalIds"] == ["kml-map-0-3"]


def test_cross_operator_terminals_use_the_tighter_radius() -> None:
    doc = associate(
        one_route_catalog(), read_terminals(TERMINALS), {10: WAY_10}, AssociationParams()
    )
    ids = {a["terminalId"][-3:] for a in doc["routes"][0]["terminals"]}
    assert "0-2" not in ids and "0-1" in ids  # 67 m > default 50 m cross-operator radius


@pytest.mark.parametrize(
    ("name", "desc", "expected"),
    [
        ("Sitio Calafias", None, ("BASE", None)),
        ("Base Azul", "Destinos: UABC", ("BASE", None)),
        ("TRANSPORTES X, S.A. DE C.V", "Oficinas Tel: 01", ("EXCLUDED", "ADMIN_OFFICE")),
        ("Dirección Municipal de Vialidad y Transporte", None, ("EXCLUDED", "ADMIN_OFFICE")),
        ("Parque", None, ("EXCLUDED", "NOT_A_STOP_NAME")),
    ],
)
def test_classify_terminal(name, desc, expected) -> None:
    assert classify_terminal(name, desc) == expected


def test_short_terminal_id() -> None:
    assert short_terminal_id("kml-1LMUYlEwYEH1aoW3flb0jpUIh-IM-7-35") == "t7-35"
    assert short_terminal_id("odd") == "odd"


@pytest.mark.parametrize(
    "mutate",
    [
        lambda f: f["geometry"].update(type="Point"),
        lambda f: f["geometry"]["coordinates"][0].pop(),  # ring no longer closed
        lambda f: f["properties"].pop("terminalId"),
        lambda f: f["geometry"]["coordinates"][0][0].__setitem__(0, 500.0),
    ],
)
def test_invalid_terminals_have_a_stable_code(mutate) -> None:
    bad = terminal_feature("0-1", "Sitio", -117.0, LAT)
    mutate(bad)
    with pytest.raises(PrepFailure) as caught:
        read_terminals({"features": [bad]})
    assert caught.value.code == "TERMINALS_INPUT_INVALID"


def test_cli_associate_writes_a_new_version_and_leaves_the_parent_untouched(tmp_path: Path) -> None:
    parent_dir, _ = write_catalog(docs_for([feature("r1")]), tmp_path / "cat")
    before = {p.name: p.read_bytes() for p in parent_dir.iterdir()}
    inputs = tmp_path / "in"
    inputs.mkdir()
    (inputs / "terminals.geojson").write_text(json.dumps(TERMINALS))
    (inputs / "osm-roads.raw-0.json").write_text(json.dumps(osm_roads({10: WAY_10})))
    args = ["associate", "--catalog", str(parent_dir), "--input-dir", str(inputs),
            "--out-root", str(tmp_path / "cat")]  # fmt: skip
    assert cli.main(args) == 0
    assert cli.main(args) == 0  # identical content: no-op
    assert {p.name: p.read_bytes() for p in parent_dir.iterdir()} == before
    (child_dir,) = [p for p in (tmp_path / "cat").iterdir() if p != parent_dir]
    child = load_catalog(child_dir)
    assert child.version != parent_dir.name and child.manifest["schemaVersion"] == "1.1.0"
    assert child.manifest["parentCatalogVersion"] == parent_dir.name
    assert (child_dir / "routes.json").read_bytes() == before["routes.json"]
    assert child.terminals is not None and child.terminals["routes"][0]["hasTerminals"]
    sources = json.loads((child_dir / "sources.json").read_bytes())
    assert "terminals.geojson" in sources["terminals"]["inputFiles"]
    # tampering with terminals.json is detected on load
    (child_dir / "terminals.json").write_bytes(b"{}")
    with pytest.raises(PrepFailure) as caught:
        load_catalog(child_dir)
    assert caught.value.code == "CATALOG_CHECKSUM_MISMATCH"


@settings(max_examples=100, deadline=None)
@given(
    st.lists(
        st.tuples(st.floats(-117.022, -117.008), st.floats(LAT - 0.003, LAT + 0.003)),
        max_size=6,
    ),
    st.floats(20, 300),
)
def test_property_t1_associations_respect_radius_and_route_order(points, radius) -> None:
    """Property T1. Validates: every association is within its radius; output is ordered along
    the route and deterministic."""
    feats = {
        "features": [
            terminal_feature(f"0-{i}", "Sitio", lon, lat, "op" if i % 2 else "other")
            for i, (lon, lat) in enumerate(points)
        ]
    }
    params = AssociationParams(radius, radius / 2)
    a = associate(one_route_catalog(), read_terminals(feats), {10: WAY_10}, params)
    b = associate(one_route_catalog(), read_terminals(feats), {10: WAY_10}, params)
    assert a == b
    along = [x["alongRouteM"] for x in a["routes"][0]["terminals"]]
    assert along == sorted(along)
    for x in a["routes"][0]["terminals"]:
        limit = radius if x["sameOperator"] else radius / 2
        assert x["distanceM"] <= limit + 1e-6
