"""Property tests for the sidewalk deriver (sidewalk-geometry proposal section 8, G-2).

Inputs are generated straight and bent polylines in the manifest projection, with generated way
tags. Nothing is observed data. Default hypothesis budget (no ``max_examples`` override).
"""

from __future__ import annotations

import math
import re
from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts.validation import parse_contract

from simtj_geoprep.artifacts import document_bytes
from simtj_geoprep.projection import Projection
from simtj_geoprep.settings import EPSG_32611_PROJ
from simtj_geoprep.sidewalks import (
    CrossingNode,
    EdgeInput,
    SidewalkTags,
    WayInfo,
    derive_sidewalks,
    is_skipped_class,
)

PROJECTION = Projection(EPSG_32611_PROJ)
REVISION = "net-prop-v1"
ORIGIN_X, ORIGIN_Y = 500_000.0, 3_598_000.0
HIGHWAYS = ["primary", "secondary", "residential", "motorway", "trunk", "service", "primary_link"]
ID_PATTERN = re.compile(r"^sw:(?P<host>.+):(?P<side>[LR])$")

way_infos = st.builds(
    WayInfo,
    st.sampled_from(HIGHWAYS),
    st.one_of(
        st.just(SidewalkTags()),
        st.builds(SidewalkTags, st.just(True), st.booleans(), st.booleans()),
    ),
)


@st.composite
def polylines(draw: st.DrawFn) -> tuple[tuple[float, float], ...]:
    x, y = ORIGIN_X + draw(st.floats(0, 2000)), ORIGIN_Y + draw(st.floats(0, 2000))
    points = [(x, y)]
    for _ in range(draw(st.integers(1, 4))):
        heading = draw(st.floats(0, 2 * math.pi))
        step = draw(st.floats(5, 200))
        x, y = x + step * math.cos(heading), y + step * math.sin(heading)
        points.append((x, y))
    return tuple(points)


@st.composite
def scenarios(
    draw: st.DrawFn,
) -> tuple[list[EdgeInput], dict[int, WayInfo], list[CrossingNode]]:
    way_count = draw(st.integers(1, 6))
    ways = {100 + i: draw(way_infos) for i in range(way_count)}
    edges: list[EdgeInput] = []
    for way_id in ways:
        shape = draw(polylines())
        lane_width = draw(st.floats(2.5, 4.5))
        edges.append(EdgeInput(str(way_id), (way_id,), shape, lane_width, shape, lane_width))
        if draw(st.booleans()):  # reverse edge, so the road is two-way
            back = shape[::-1]
            edges.append(EdgeInput(f"-{way_id}", (way_id,), back, lane_width, back, lane_width))
    node_ids = draw(st.lists(st.integers(1, 10**12), max_size=8, unique=True))
    crossings = [
        CrossingNode(
            n,
            draw(st.floats(-117.1, -116.9)),
            draw(st.floats(32.4, 32.6)),
            draw(st.sampled_from([None, "marked", "uncontrolled", "traffic_signals"])),
        )
        for n in node_ids
    ]
    return edges, ways, crossings


def run(
    edges: list[EdgeInput], ways: dict[int, WayInfo], crossings: list[CrossingNode]
) -> dict[str, Any]:
    result = derive_sidewalks(
        edges, ways, crossings, network_revision_id=REVISION, projection=PROJECTION
    )
    return result.document


@given(scenarios(), st.randoms(use_true_random=False))
def test_property_same_inputs_give_the_same_bytes(
    scenario: tuple[list[EdgeInput], dict[int, WayInfo], list[CrossingNode]], rnd: Any
) -> None:
    """Property S-G1: equal inputs, in any order, give identical bytes.
    Validates: proposal section 8 (G-2), deterministic output."""
    edges, ways, crossings = scenario
    first = document_bytes(run(edges, ways, crossings))
    shuffled_edges, shuffled_crossings = list(edges), list(crossings)
    rnd.shuffle(shuffled_edges)
    rnd.shuffle(shuffled_crossings)
    assert document_bytes(run(shuffled_edges, ways, shuffled_crossings)) == first


@given(scenarios())
def test_property_document_satisfies_the_contract_and_stays_near_its_host(
    scenario: tuple[list[EdgeInput], dict[int, WayInfo], list[CrossingNode]],
) -> None:
    """Property S-G2: the document parses under the contract; every sidewalk coordinate is
    finite, ``[lon, lat]`` and within the host edge's box padded by its recorded offset."""
    edges, ways, crossings = scenario
    document = run(edges, ways, crossings)
    assert parse_contract("SidewalksFeatureCollection", document).ok
    by_id = {e.edge_id: e for e in edges}
    for feature in document["features"]:
        if feature["properties"]["kind"] != "sidewalk":
            continue
        host = by_id[feature["properties"]["hostEdgeId"]]
        offset = feature["properties"]["offsetMeters"]
        xs = [p[0] for p in host.right_lane_shape]
        ys = [p[1] for p in host.right_lane_shape]
        pad = 3 * offset  # a mitre join can reach past the offset; bounded by MITRE_LIMIT
        for lon, lat in feature["geometry"]["coordinates"]:
            assert math.isfinite(lon) and math.isfinite(lat)
            assert -180 <= lon <= 180 and -90 <= lat <= 90
            x, y = PROJECTION.to_local(lon, lat)
            assert min(xs) - pad <= x <= max(xs) + pad
            assert min(ys) - pad <= y <= max(ys) + pad
        # [lon, lat], not [lat, lon]: Tijuana longitude is negative, latitude is about 32.5.
        lon, lat = feature["geometry"]["coordinates"][0]
        assert lon < -100 and 30 < lat < 35


@given(scenarios())
def test_property_ids_are_unique_and_embed_host_and_side(
    scenario: tuple[list[EdgeInput], dict[int, WayInfo], list[CrossingNode]],
) -> None:
    """Property S-G3: host edge ids resolve; feature ids are unique; an ``sw:`` id embeds its
    own ``hostEdgeId`` and side letter."""
    edges, ways, crossings = scenario
    edge_ids = {e.edge_id for e in edges}
    features = run(edges, ways, crossings)["features"]
    ids = [f["id"] for f in features]
    assert len(ids) == len(set(ids))
    for feature in features:
        props = feature["properties"]
        if props["kind"] != "sidewalk":
            continue
        assert props["hostEdgeId"] in edge_ids
        match = ID_PATTERN.match(feature["id"])
        assert match is not None
        assert match["host"] == props["hostEdgeId"]
        assert match["side"] == props["side"][0]


@given(scenarios())
def test_property_source_matches_the_tags_and_never_claims_a_footway(
    scenario: tuple[list[EdgeInput], dict[int, WayInfo], list[CrossingNode]],
) -> None:
    """Property S-G4: ``DERIVED_OFFSET`` exactly when the host way has no sidewalk tag, a tagged
    way gives ``OSM_SIDEWALK_TAG`` only, and ``OSM_FOOTWAY`` never appears (step 1)."""
    edges, ways, crossings = scenario
    by_id = {e.edge_id: e for e in edges}
    for feature in run(edges, ways, crossings)["features"]:
        props = feature["properties"]
        assert props["source"] != "OSM_FOOTWAY"
        if props["kind"] != "sidewalk":
            continue
        way = ways[by_id[props["hostEdgeId"]].way_ids[0]]
        expected = "OSM_SIDEWALK_TAG" if way.sidewalk.tagged else "DERIVED_OFFSET"
        assert props["source"] == expected
        assert "offsetMeters" in props and props["offsetMeters"] > 0


@given(scenarios())
def test_property_no_sidewalk_on_skipped_classes_or_tagged_no(
    scenario: tuple[list[EdgeInput], dict[int, WayInfo], list[CrossingNode]],
) -> None:
    """Property S-G5: a skipped road class, or a way whose tags name no side, gets no sidewalk."""
    edges, ways, crossings = scenario
    by_id = {e.edge_id: e for e in edges}
    for feature in run(edges, ways, crossings)["features"]:
        props = feature["properties"]
        if props["kind"] != "sidewalk":
            continue
        way = ways[by_id[props["hostEdgeId"]].way_ids[0]]
        assert not is_skipped_class(way.highway)
        if way.sidewalk.tagged:
            assert way.sidewalk.left or way.sidewalk.right


@given(scenarios())
def test_property_crossings_are_exactly_the_mapped_nodes(
    scenario: tuple[list[EdgeInput], dict[int, WayInfo], list[CrossingNode]],
) -> None:
    """Property S-G6: crossing features are the input crossing nodes, with source ``OSM_NODE``
    and the node's own position. None is invented, none is lost."""
    edges, ways, crossings = scenario
    features = [f for f in run(edges, ways, crossings)["features"] if f["id"].startswith("cr:")]
    assert {f["id"] for f in features} == {f"cr:{n.node_id}" for n in crossings}
    nodes = {n.node_id: n for n in crossings}
    for feature in features:
        props = feature["properties"]
        assert props["kind"] == "crossing" and props["source"] == "OSM_NODE"
        node = nodes[props["osmNodeId"]]
        lon, lat = feature["geometry"]["coordinates"]
        assert abs(lon - node.lon) < 1e-6 and abs(lat - node.lat) < 1e-6


@given(scenarios(), st.integers(0, 12))
def test_property_cap_is_respected_and_counts_add_up(
    scenario: tuple[list[EdgeInput], dict[int, WayInfo], list[CrossingNode]], cap: int
) -> None:
    """Property S-G7: the feature count never passes the cap, and kept plus dropped is the
    uncapped total."""
    edges, ways, crossings = scenario
    full = len(run(edges, ways, crossings)["features"])
    result = derive_sidewalks(
        edges,
        ways,
        crossings,
        network_revision_id=REVISION,
        projection=PROJECTION,
        max_features=cap,
    )
    kept = len(result.document["features"])
    assert kept <= cap
    assert kept + result.dropped_features == full
