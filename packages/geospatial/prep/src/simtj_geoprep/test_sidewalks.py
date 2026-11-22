"""Tests for ``sidewalks.py`` (sidewalk-geometry proposal G-2).

The edges here are hand-written straight lines in the manifest projection, not observed data.
The Zona Rio checks read the committed reference revision.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import pytest
from simtj_contracts.validation import parse_contract

from simtj_geoprep.artifacts import document_bytes, sha256_checksum
from simtj_geoprep.projection import Projection
from simtj_geoprep.settings import EPSG_32611_PROJ
from simtj_geoprep.sidewalks import (
    DEFAULT_LANE_WIDTH_METERS,
    MAX_SIDEWALK_FEATURES,
    SIDEWALK_HALF_WIDTH_METERS,
    SIDEWALK_KERB_GAP_METERS,
    CrossingNode,
    EdgeInput,
    SidewalkTags,
    WayInfo,
    derive_sidewalks,
    is_skipped_class,
    parse_sidewalk_tags,
    planned_sides,
)

PROJECTION = Projection(EPSG_32611_PROJ)
REVISION = "net-test-v1"
ORIGIN_X, ORIGIN_Y = 500_000.0, 3_598_000.0  # inside UTM zone 11N, near Tijuana
EXPECTED_OFFSET = (
    DEFAULT_LANE_WIDTH_METERS / 2 + SIDEWALK_KERB_GAP_METERS + SIDEWALK_HALF_WIDTH_METERS
)
REFERENCE = Path(__file__).resolve().parents[5] / "fixtures" / "zona-rio" / "reference"


def straight_edge(
    edge_id: str, way_ids: tuple[int, ...] = (10,), length: float = 100.0
) -> EdgeInput:
    """A single-lane edge running east along y = ORIGIN_Y, then reversed for ``-`` ids."""
    shape = ((ORIGIN_X, ORIGIN_Y), (ORIGIN_X + length, ORIGIN_Y))
    if edge_id.startswith("-"):
        shape = shape[::-1]
    return EdgeInput(edge_id, way_ids, shape, 3.2, shape, 3.2)


def derive(
    edges: list[EdgeInput],
    ways: dict[int, WayInfo],
    crossings: list[CrossingNode] | None = None,
) -> dict[str, Any]:
    result = derive_sidewalks(
        edges, ways, crossings or [], network_revision_id=REVISION, projection=PROJECTION
    )
    assert parse_contract("SidewalksFeatureCollection", result.document).ok
    return result.document


def local(position: list[float]) -> tuple[float, float]:
    return PROJECTION.to_local(position[0], position[1])


# --- tag parsing ----------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ({}, SidewalkTags()),
        ({"sidewalk": "both"}, SidewalkTags(True, True, True)),
        ({"sidewalk": "yes"}, SidewalkTags(True, True, True)),
        ({"sidewalk": "left"}, SidewalkTags(True, True, False)),
        ({"sidewalk": "right"}, SidewalkTags(True, False, True)),
        ({"sidewalk": "no"}, SidewalkTags(True, False, False)),
        ({"sidewalk": "none"}, SidewalkTags(True, False, False)),
        ({"sidewalk": "unknown-word"}, SidewalkTags()),
        ({"sidewalk:both": "yes"}, SidewalkTags(True, True, True)),
        ({"sidewalk:left": "yes"}, SidewalkTags(True, True, False)),
        ({"sidewalk:right": "yes", "sidewalk:left": "no"}, SidewalkTags(True, False, True)),
        ({"sidewalk": "both", "sidewalk:left": "no"}, SidewalkTags(True, False, True)),
    ],
)
def test_parse_sidewalk_tags(tags: dict[str, str], expected: SidewalkTags) -> None:
    assert parse_sidewalk_tags(tags) == expected


@pytest.mark.parametrize(
    ("highway", "skipped"),
    [
        ("motorway", True),
        ("trunk", True),
        ("motorway_link", True),
        ("primary_link", True),
        ("service", True),
        (None, True),
        ("primary", False),
        ("residential", False),
        ("living_street", False),
    ],
)
def test_class_skip_table(highway: str | None, skipped: bool) -> None:
    assert is_skipped_class(highway) is skipped


def test_planned_sides_follow_the_way_frame() -> None:
    both = WayInfo("primary", SidewalkTags(True, True, True))
    left = WayInfo("primary", SidewalkTags(True, True, False))
    none = WayInfo("primary", SidewalkTags(True, False, False))
    untagged = WayInfo("primary")
    assert planned_sides("1", True, untagged) == [("RIGHT", "DERIVED_OFFSET")]
    assert planned_sides("1", False, untagged) == [("RIGHT", "DERIVED_OFFSET")]
    assert planned_sides("1", True, none) == []
    # One-way edge: tags name left and right directly.
    assert planned_sides("1", False, both) == [
        ("RIGHT", "OSM_SIDEWALK_TAG"),
        ("LEFT", "OSM_SIDEWALK_TAG"),
    ]
    assert planned_sides("1", False, left) == [("LEFT", "OSM_SIDEWALK_TAG")]
    # Two-way road with a left-only tag: only the reverse edge's right is the way's left.
    assert planned_sides("1", True, left) == []
    assert planned_sides("-1", True, left) == [("RIGHT", "OSM_SIDEWALK_TAG")]
    # A skipped class gets nothing, whatever the tags say.
    assert planned_sides("1", True, WayInfo("motorway", SidewalkTags(True, True, True))) == []


# --- geometry -------------------------------------------------------------------------------
def test_derived_right_side_sits_on_the_right_at_the_recorded_offset() -> None:
    document = derive([straight_edge("10")], {10: WayInfo("primary")})
    (feature,) = document["features"]
    assert feature["id"] == "sw:10:R"
    props = feature["properties"]
    assert (props["source"], props["side"], props["hostEdgeId"]) == (
        "DERIVED_OFFSET",
        "RIGHT",
        "10",
    )
    assert props["offsetMeters"] == pytest.approx(EXPECTED_OFFSET)
    assert props["osmWayIds"] == [10]
    assert props["highwayClass"] == "primary"
    for position in feature["geometry"]["coordinates"]:
        x, y = local(position)
        assert y == pytest.approx(
            ORIGIN_Y - EXPECTED_OFFSET, abs=0.05
        )  # east-bound: right is south
        assert ORIGIN_X - 0.1 <= x <= ORIGIN_X + 100.1


def test_two_way_road_gets_one_sidewalk_per_direction() -> None:
    edges = [straight_edge("10"), straight_edge("-10")]
    document = derive(edges, {10: WayInfo("secondary")})
    assert [f["id"] for f in document["features"]] == ["sw:-10:R", "sw:10:R"]
    ys = {f["id"]: local(f["geometry"]["coordinates"][0])[1] for f in document["features"]}
    assert ys["sw:10:R"] < ORIGIN_Y < ys["sw:-10:R"]  # opposite sides of the street


def test_one_way_with_both_sides_tagged_gets_left_and_right() -> None:
    way = WayInfo("tertiary", SidewalkTags(True, True, True))
    document = derive([straight_edge("10")], {10: way})
    assert [(f["id"], f["properties"]["source"]) for f in document["features"]] == [
        ("sw:10:L", "OSM_SIDEWALK_TAG"),
        ("sw:10:R", "OSM_SIDEWALK_TAG"),
    ]


def test_sidewalk_no_and_skipped_classes_give_no_feature() -> None:
    ways = {
        10: WayInfo("primary", SidewalkTags(True, False, False)),
        11: WayInfo("motorway"),
        12: WayInfo("service"),
        13: WayInfo("secondary_link"),
    }
    edges = [straight_edge(str(w), (w,)) for w in ways]
    assert derive(edges, ways)["features"] == []


def test_edge_without_a_described_way_is_not_guessed() -> None:
    document = derive([straight_edge("10", way_ids=()), straight_edge("11", (99,))], {})
    assert document["features"] == []


def test_degenerate_edge_is_dropped_not_stretched() -> None:
    short = EdgeInput(
        "10",
        (10,),
        ((ORIGIN_X, ORIGIN_Y), (ORIGIN_X + 0.5, ORIGIN_Y)),
        3.2,
        ((ORIGIN_X, ORIGIN_Y), (ORIGIN_X + 0.5, ORIGIN_Y)),
        3.2,
    )
    assert derive([short], {10: WayInfo("primary")})["features"] == []


# --- crossings ------------------------------------------------------------------------------
def test_crossings_come_only_from_mapped_nodes() -> None:
    assert derive([straight_edge("10")], {10: WayInfo("primary")})["features"][0]["id"] == "sw:10:R"
    nodes = [CrossingNode(456, -117.0, 32.52, "marked"), CrossingNode(123, -117.01, 32.53)]
    document = derive([], {}, nodes)
    assert [f["id"] for f in document["features"]] == ["cr:123", "cr:456"]
    first, second = document["features"]
    assert first["properties"] == {"kind": "crossing", "source": "OSM_NODE", "osmNodeId": 123}
    assert second["properties"]["crossing"] == "marked"
    assert first["geometry"] == {"type": "Point", "coordinates": [-117.01, 32.53]}


def test_crossing_tag_value_outside_the_contract_pattern_is_omitted() -> None:
    document = derive([], {}, [CrossingNode(1, -117.0, 32.5, "Zebra Crossing")])
    assert "crossing" not in document["features"][0]["properties"]


def test_duplicate_and_non_finite_crossings_are_dropped() -> None:
    nodes = [
        CrossingNode(5, -117.0, 32.5),
        CrossingNode(5, -117.0, 32.5),
        CrossingNode(6, math.nan, 32.5),
    ]
    assert [f["id"] for f in derive([], {}, nodes)["features"]] == ["cr:5"]


# --- cap ------------------------------------------------------------------------------------
def test_cap_drops_crossings_before_sidewalks() -> None:
    edges = [straight_edge(str(i)) for i in range(3)]
    nodes = [CrossingNode(i, -117.0, 32.5) for i in range(1, 4)]
    result = derive_sidewalks(
        edges,
        {10: WayInfo("primary")},
        nodes,
        network_revision_id=REVISION,
        projection=PROJECTION,
        max_features=4,
    )
    # edge "10" is the only one with way 10 resolved: three edges share way 10 here.
    assert result.dropped_features == 2
    assert len(result.document["features"]) == 4
    assert {f["id"] for f in result.document["features"] if f["id"].startswith("sw:")} == {
        "sw:0:R",
        "sw:1:R",
        "sw:2:R",
    }


def test_the_default_cap_is_the_contract_bound() -> None:
    assert MAX_SIDEWALK_FEATURES == 150_000


# --- Zona Rio reference revision ------------------------------------------------------------
def _reference() -> tuple[dict[str, Any], dict[str, Any], bytes]:
    manifest = json.loads((REFERENCE / "manifest.json").read_text(encoding="utf-8"))
    raw = (REFERENCE / "sidewalks.geojson").read_bytes()
    return manifest, json.loads(raw), raw


def test_reference_sidewalks_are_listed_in_the_manifest_with_their_checksum() -> None:
    manifest, document, raw = _reference()
    assert manifest["schemaVersion"] == "1.1.0"
    (entry,) = [a for a in manifest["artifacts"] if a["role"] == "sidewalks"]
    assert entry["bytes"] == len(raw)
    assert entry["checksum"] == sha256_checksum(raw)
    assert entry["s3Key"].endswith("/revisions/net-fixture-zona-rio-v1/sidewalks.geojson")
    assert parse_contract("SidewalksFeatureCollection", document).ok
    assert raw == document_bytes(document)  # canonical bytes


def test_reference_network_and_id_mapping_checksums_did_not_change() -> None:
    # Pinned values from before sidewalks existed (see fixtures/zona-rio/reference/README.md).
    manifest, _, _ = _reference()
    by_role = {a["role"]: a for a in manifest["artifacts"]}
    assert by_role["network"]["checksum"] == (
        "sha256:01c356827bd0d16871fb787a4c73baa61b68e756f03e6ac6dae4b57cee474f36"
    )
    assert by_role["idMapping"]["checksum"] == (
        "sha256:0c68d74c09f9266de8836a62f31be38927c362ea3c81926270b8a51d7b8bb5a9"
    )
    assert manifest["idMappingChecksum"] == by_role["idMapping"]["checksum"]
    assert by_role["roads"]["checksum"] == (
        "sha256:4166833e18b8fb54ede1db159bbcc6467ac8dfc4dfadabaffea138b6cbbdfec8"
    )


def test_reference_has_no_footway_source_and_no_unmapped_crossing() -> None:
    _, document, _ = _reference()
    sources = {f["properties"]["source"] for f in document["features"]}
    assert sources <= {"DERIVED_OFFSET", "OSM_SIDEWALK_TAG", "OSM_NODE"}
    ids = json.loads((REFERENCE / "network-id-index.json").read_text(encoding="utf-8"))
    edge_ids = set(ids["edgeIds"])
    for feature in document["features"]:
        if feature["properties"]["kind"] == "sidewalk":
            assert feature["properties"]["hostEdgeId"] in edge_ids
