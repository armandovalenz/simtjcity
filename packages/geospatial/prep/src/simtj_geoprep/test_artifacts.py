"""Tests for ``artifacts.py``. The network is built by the REAL netconvert (never fabricated)."""

from __future__ import annotations

import math
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep.artifacts import (
    ARTIFACT_ROLES,
    _edge_mapping,
    _junction_mapping,
    build_feature_index,
    build_id_mapping,
    build_manifest,
    build_network_id_index,
    build_roads,
    document_bytes,
    extend_to_junctions,
    id_mapping_for_transit,
    read_net,
    read_pt_stops,
    sha256_checksum,
)
from simtj_geoprep.boundary import BoxExtent
from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.netconvert import (
    NetconvertPaths,
    build_command,
    netconvert_version,
    resolve_netconvert,
    run_netconvert,
)
from simtj_geoprep.projection import Projection
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.transit import OsmRouteRelation, derive_transit_routes

BINARY = resolve_netconvert()
pytestmark = pytest.mark.skipif(BINARY is None, reason="netconvert binary not found")

REVISION = "net-test-v1"
# Hand-written crossing of two bidirectional tertiary roads near Zona Rio, with two bus stops
# (nodes 6 and 7) and a bus route relation over them. Not observed data.
OSM = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="hand-written test fixture">
  <node id="1" lat="32.5300" lon="-117.0220"/>
  <node id="2" lat="32.5300" lon="-117.0180"/>
  <node id="3" lat="32.5300" lon="-117.0200"/>
  <node id="4" lat="32.5320" lon="-117.0200"/>
  <node id="5" lat="32.5280" lon="-117.0200"/>
  <node id="6" lat="32.5300" lon="-117.0210">
    <tag k="highway" v="bus_stop"/><tag k="public_transport" v="platform"/>
    <tag k="bus" v="yes"/><tag k="name" v="Stop A"/>
  </node>
  <node id="7" lat="32.5300" lon="-117.0190">
    <tag k="highway" v="bus_stop"/><tag k="public_transport" v="platform"/>
    <tag k="bus" v="yes"/><tag k="name" v="Stop B"/>
  </node>
  <way id="10"><nd ref="1"/><nd ref="6"/><nd ref="3"/><tag k="highway" v="tertiary"/></way>
  <way id="11"><nd ref="3"/><nd ref="7"/><nd ref="2"/><tag k="highway" v="tertiary"/></way>
  <way id="12"><nd ref="4"/><nd ref="3"/><tag k="highway" v="tertiary"/></way>
  <way id="13"><nd ref="3"/><nd ref="5"/><tag k="highway" v="tertiary"/></way>
</osm>
"""
ROUTE = OsmRouteRelation(
    100, {"name": "Route 100", "interval": "12"}, (("n", 6, "platform"), ("n", 7, "platform"))
)
# Covers only way 10 (west arm); every other edge is "buffer".
WEST_BOX = BoxExtent(west=-117.0225, south=32.5275, east=-117.0201, north=32.5325)
BBOX = (-117.0225, 32.5275, -117.0175, 32.5325)


@pytest.fixture(scope="module")
def built(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    work = tmp_path_factory.mktemp("net")
    settings = ConversionSettings()
    (work / "source.osm.xml").write_text(OSM, encoding="utf-8")
    paths = NetconvertPaths(
        work / "source.osm.xml", work / "network.net.xml", work / "stops.xml", work / "lines.xml"
    )
    assert BINARY is not None
    run_netconvert(build_command(settings, paths, BINARY), correlation_id="corr-test")
    net = read_net(paths.net_file)
    edge_ids = [e.getID() for e in net.getEdges(withInternal=False)]
    stops = read_pt_stops(paths.stops_file, edge_ids)
    projection = Projection(settings.projection)
    id_mapping = build_id_mapping(net, REVISION, stops)
    derivation = derive_transit_routes(
        [ROUTE],
        SimpleNamespace(transit_stop_ids=[s.stop_id for s in stops]),  # type: ignore[arg-type]
        id_mapping_for_transit(id_mapping),
        settings.default_headway_minutes,
    )
    return {
        "net": net,
        "paths": paths,
        "settings": settings,
        "stops": stops,
        "projection": projection,
        "id_mapping": id_mapping,
        "routes": derivation.routes,
        "version": netconvert_version(BINARY),
    }


def _roads(built: dict[str, Any], box: BoxExtent = WEST_BOX) -> dict[str, Any]:
    return build_roads(
        built["net"],
        network_revision_id=REVISION,
        projection=built["projection"],
        study_box=box,
        stops=built["stops"],
        transit_routes=built["routes"],
    )


def test_id_mapping_reads_orig_id_from_the_lane_param(built: dict[str, Any]) -> None:
    edges = {e["edgeId"]: e for e in built["id_mapping"]["edges"]}
    assert set(edges) == {"10", "-10", "11", "-11", "12", "-12", "13", "-13"}
    assert edges["-10"] == {"edgeId": "-10", "provenance": "INHERITED", "osmWayIds": [10]}
    assert edges["13"]["osmWayIds"] == [13]
    junctions = {j["junctionId"]: j for j in built["id_mapping"]["junctions"]}
    assert junctions["3"] == {"junctionId": "3", "provenance": "INHERITED", "osmNodeIds": [3]}
    assert built["id_mapping"]["transitStops"] == [
        {"stopId": "6", "osmRefs": [{"type": "node", "id": 6}]},
        {"stopId": "7", "osmRefs": [{"type": "node", "id": 7}]},
    ]


def test_all_documents_carry_the_same_id_set(built: dict[str, Any]) -> None:
    net = built["net"]
    index = build_network_id_index(net, REVISION, built["stops"], built["routes"])
    roads = _roads(built)
    findex = build_feature_index(
        net, network_revision_id=REVISION, projection=built["projection"], bbox_wgs84=BBOX
    )
    raw_edges = {e.getID() for e in net.getEdges(withInternal=True) if e.getFunction() == ""}
    raw_junctions = {n.getID() for n in net.getNodes() if n.getType() != "internal"}
    assert set(index["edgeIds"]) == raw_edges == {e["edgeId"] for e in built["id_mapping"]["edges"]}
    assert set(index["junctionIds"]) == raw_junctions
    assert raw_junctions == {j["junctionId"] for j in built["id_mapping"]["junctions"]}
    assert {f["id"] for f in roads["features"] if f["properties"]["kind"] == "edge"} == raw_edges
    assert {e["edgeId"] for e in findex["edges"]} == raw_edges
    assert {j["junctionId"] for j in findex["junctions"]} == raw_junctions
    assert index["transitStopIds"] == ["6", "7"]
    assert (
        index["transitRouteIds"]
        == ["osm-route-100"]
        == [r["routeId"] for r in roads["transitRoutes"]]
    )
    assert roads["transitRoutes"][0]["stopIds"] == ["6", "7"]
    assert roads["transitRoutes"][0]["headwayMinutes"] == 12


def test_roads_use_lon_lat_order_and_mark_buffer_edges(built: dict[str, Any]) -> None:
    roads = _roads(built)
    for feature in roads["features"]:
        geometry = feature["geometry"]
        positions = (
            geometry["coordinates"]
            if geometry["type"] == "LineString"
            else [geometry["coordinates"]]
        )
        for lon, lat in positions:
            assert -117.03 < lon < -117.01  # longitude first
            assert 32.52 < lat < 32.54
    in_area = {
        f["id"]: f["properties"]["inStudyArea"]
        for f in roads["features"]
        if f["properties"]["kind"] == "edge"
    }
    assert in_area["10"] and in_area["-10"]
    assert not any(in_area[i] for i in ("11", "-11", "12", "-12", "13", "-13"))  # buffer (2.5)
    stop = next(
        f for f in roads["features"] if f["properties"]["kind"] == "stop" and f["id"] == "6"
    )
    assert stop["properties"]["edgeId"] == "10"
    assert stop["geometry"]["coordinates"][0] == pytest.approx(-117.0210, abs=2e-4)


def test_feature_index_lists_edges_in_every_overlapping_cell(built: dict[str, Any]) -> None:
    doc = build_feature_index(
        built["net"],
        network_revision_id=REVISION,
        projection=built["projection"],
        bbox_wgs84=BBOX,
    )
    grid = doc["grid"]
    assert grid["cellSizeMeters"] == 50
    cells = {(c["col"], c["row"]): c for c in doc["cells"]}
    assert [(c["row"], c["col"]) for c in doc["cells"]] == sorted(
        (c["row"], c["col"]) for c in doc["cells"]
    )
    for index, edge in enumerate(doc["edges"]):
        coords = edge["coordinates"]
        for (lon_a, lat_a), (lon_b, lat_b) in zip(coords, coords[1:], strict=False):
            for lon, lat in (
                (lon_a, lat_a),
                (lon_b, lat_b),
                ((lon_a + lon_b) / 2, (lat_a + lat_b) / 2),
            ):
                col = min(
                    grid["cols"] - 1, max(0, int((lon - grid["originLon"]) // grid["cellLonDeg"]))
                )
                row = min(
                    grid["rows"] - 1, max(0, int((lat - grid["originLat"]) // grid["cellLatDeg"]))
                )
                assert index in cells[(col, row)]["edges"]
    long_edge = next(i for i, e in enumerate(doc["edges"]) if e["edgeId"] == "10")
    assert (
        sum(long_edge in c["edges"] for c in doc["cells"]) >= 3
    )  # ~180 m spans several 50 m cells


def test_manifest_checksums_recompute_and_list_every_role(built: dict[str, Any]) -> None:
    net = built["net"]
    blobs = {
        "boundary": b"boundary\n",
        "sourceOsm": OSM.encode(),
        "roads": document_bytes(_roads(built)),
        "network": built["paths"].net_file.read_bytes(),
        "conversionSettings": document_bytes(
            built["settings"].to_document(netconvert_version=built["version"])
        ),
        "idMapping": document_bytes(built["id_mapping"]),
        "networkIdIndex": document_bytes(build_network_id_index(net, REVISION, built["stops"])),
        "featureIndex": b"{}\n",
        "networkGeometry": b"{}\n",
    }
    manifest = build_manifest(
        project_id="prj-test",
        area_id="area-test",
        network_revision_id=REVISION,
        artifact_bytes=blobs,
        bbox_wgs84=BBOX,
        settings=built["settings"],
        netconvert_version=built["version"],
        created_at="2026-01-01T00:00:00Z",
        extract_date="2026-01-01",
        edge_count=8,
        junction_count=5,
    )
    assert [a["role"] for a in manifest["artifacts"]] == list(ARTIFACT_ROLES)
    for entry in manifest["artifacts"]:
        assert entry["checksum"] == sha256_checksum(blobs[entry["role"]])
        assert entry["bytes"] == len(blobs[entry["role"]])
    assert manifest["source"]["license"] == "ODbL-1.0"
    assert manifest["source"]["provider"] == "OpenStreetMap"
    assert manifest["netconvertVersion"] == built["version"] == "1.28.0"
    assert manifest["idMappingChecksum"] == sha256_checksum(blobs["idMapping"])
    # Invalid input gives MANIFEST_INVALID, not a bare exception.
    with pytest.raises(PrepFailure) as bad_date:
        build_manifest(
            project_id="prj-test",
            area_id="area-test",
            network_revision_id=REVISION,
            artifact_bytes=blobs,
            bbox_wgs84=BBOX,
            settings=built["settings"],
            netconvert_version=built["version"],
            created_at="2026-01-01T00:00:00Z",
            extract_date="not-a-date",
            edge_count=8,
            junction_count=5,
        )
    assert bad_date.value.code == "MANIFEST_INVALID"
    with pytest.raises(PrepFailure) as missing:
        build_manifest(
            project_id="prj-test",
            area_id="area-test",
            network_revision_id=REVISION,
            artifact_bytes={},
            bbox_wgs84=BBOX,
            settings=built["settings"],
            netconvert_version=built["version"],
            created_at="2026-01-01T00:00:00Z",
            extract_date="2026-01-01",
            edge_count=0,
            junction_count=0,
        )
    assert missing.value.code == "MANIFEST_INVALID"


def test_invalid_revision_id_gives_manifest_invalid(built: dict[str, Any]) -> None:
    with pytest.raises(PrepFailure) as roads_error:
        build_roads(
            built["net"],
            network_revision_id="NOT A REVISION",
            projection=built["projection"],
            study_box=WEST_BOX,
        )
    assert roads_error.value.code == "MANIFEST_INVALID"
    with pytest.raises(PrepFailure) as index_error:
        build_network_id_index(built["net"], "NOT A REVISION")
    assert index_error.value.code == "MANIFEST_INVALID"


def test_documents_are_deterministic(built: dict[str, Any]) -> None:
    assert document_bytes(_roads(built)) == document_bytes(_roads(built))
    assert document_bytes(built["id_mapping"]) == document_bytes(
        build_id_mapping(built["net"], REVISION, built["stops"])
    )


def test_missing_stop_file_gives_no_stops(tmp_path: Path) -> None:
    assert read_pt_stops(None, ["a"]) == ()
    assert read_pt_stops(tmp_path / "absent.xml", ["a"]) == ()


def _lane(orig: str | None) -> SimpleNamespace:
    return SimpleNamespace(getParam=lambda key: orig if key == "origId" else None)


@pytest.mark.parametrize(
    ("edge_id", "orig", "expected"),
    [
        ("-10", "10", ("INHERITED", None, [10])),
        ("10#1", "10", ("GENERATED", "EDGE_SPLIT", [10])),
        ("ramp_5", "5", ("GENERATED", "RAMP_GUESS", [5])),
        ("40#1-AddedOnRampEdge", "40", ("GENERATED", "RAMP_GUESS", [40])),
        ("odd", None, ("GENERATED", "OTHER_NETCONVERT", [])),
    ],
)
def test_edge_provenance_rules(edge_id: str, orig: str | None, expected: tuple[Any, ...]) -> None:
    edge = SimpleNamespace(getID=lambda: edge_id, getLanes=lambda: [_lane(orig)])
    entry = _edge_mapping(edge)
    assert (entry["provenance"], entry.get("reason"), entry["osmWayIds"]) == expected


@pytest.mark.parametrize(
    ("junction_id", "expected"),
    [
        ("42", ("INHERITED", None, [42])),
        ("cluster_1_2", ("GENERATED", "JOINED_CLUSTER", [1, 2])),
        ("joinedS_7_8", ("GENERATED", "TLS_JOIN", [7, 8])),
        ("weird", ("GENERATED", "OTHER_NETCONVERT", [])),
        ("40#1-AddedOnRampNode", ("GENERATED", "RAMP_GUESS", [])),
    ],
)
def test_junction_provenance_rules(junction_id: str, expected: tuple[Any, ...]) -> None:
    entry = _junction_mapping(SimpleNamespace(getID=lambda: junction_id))
    assert (entry["provenance"], entry.get("reason"), entry["osmNodeIds"]) == expected


# --- roads.geojson continuity (settings 1.3.0, Requirement 10.14) ---------------------------
def _components(links: list[tuple[Any, Any]]) -> int:
    parent: dict[Any, Any] = {}

    def find(a: Any) -> Any:
        parent.setdefault(a, a)
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for a, b in links:
        parent[find(a)] = find(b)
    return len({find(n) for n in list(parent)})


def _edge_features(roads: dict[str, Any]) -> list[dict[str, Any]]:
    return [f for f in roads["features"] if f["properties"]["kind"] == "edge"]


def test_rendered_components_equal_graph_components_with_the_gap_bound(
    built: dict[str, Any],
) -> None:
    roads = build_roads(
        built["net"],
        network_revision_id=REVISION,
        projection=built["projection"],
        study_box=WEST_BOX,
        gap_bound_meters=built["settings"].road_gap_bound_meters,
    )
    features = _edge_features(roads)
    graph = _components(
        [(f["properties"]["fromJunctionId"], f["properties"]["toJunctionId"]) for f in features]
    )
    rendered = _components(
        [
            (tuple(f["geometry"]["coordinates"][0]), tuple(f["geometry"]["coordinates"][-1]))
            for f in features
        ]
    )
    assert graph == 1 and rendered == graph
    junctions = {
        f["id"]: tuple(f["geometry"]["coordinates"])
        for f in roads["features"]
        if f["properties"]["kind"] == "junction"
    }
    for f in features:  # every edge touches its junctions; ids and vertex count order unchanged
        line = f["geometry"]["coordinates"]
        assert tuple(line[0]) == junctions[f["properties"]["fromJunctionId"]]
        assert tuple(line[-1]) == junctions[f["properties"]["toJunctionId"]]


def test_without_the_gap_bound_edges_stay_the_sumo_shape(built: dict[str, Any]) -> None:
    legacy = _edge_features(_roads(built))
    extended = _edge_features(
        build_roads(
            built["net"],
            network_revision_id=REVISION,
            projection=built["projection"],
            study_box=WEST_BOX,
            gap_bound_meters=60.0,
        )
    )
    assert [f["id"] for f in legacy] == [f["id"] for f in extended]
    assert any(
        len(a["geometry"]["coordinates"]) < len(b["geometry"]["coordinates"])
        for a, b in zip(legacy, extended, strict=True)
    )


_xy = st.tuples(st.floats(-1e5, 1e5), st.floats(-1e5, 1e5))


@given(st.lists(_xy, min_size=2, max_size=6), _xy, _xy, st.floats(0.0, 500.0))
def test_property_extend_to_junctions_is_bounded_and_keeps_the_shape(
    shape: list[tuple[float, float]],
    start: tuple[float, float],
    end: tuple[float, float],
    bound: float,
) -> None:
    """Property: the shape is a contiguous slice of the result; an end gets the junction centre
    exactly when it is within the bound; ``None`` changes nothing."""
    out = extend_to_junctions(shape, start, end, bound)
    lead = len(out) - len(shape) - (1 if out[-1] != shape[-1] else 0)
    assert lead in (0, 1)
    assert out[lead : lead + len(shape)] == shape  # original vertices are untouched
    if lead:
        assert out[0] == start and math.dist(start, shape[0]) <= bound
    if out[-1] != shape[-1]:
        assert out[-1] == end and math.dist(end, shape[-1]) <= bound
    assert extend_to_junctions(shape, start, end, None) == shape
