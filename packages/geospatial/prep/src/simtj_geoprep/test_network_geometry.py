"""Tests for ``network_geometry.py`` (DC-41). The network is built by the REAL netconvert."""

from __future__ import annotations

import math
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import NetworkGeometry

from simtj_geoprep.artifacts import sha256_checksum
from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.network_geometry import (
    CANONICAL_VCLASSES,
    _polygon,
    build_network_geometry,
    resolve_allow,
)
from simtj_geoprep.projection import Projection
from simtj_geoprep.test_artifacts import BINARY, REVISION, built  # noqa: F401

pytestmark = pytest.mark.skipif(BINARY is None, reason="netconvert binary not found")


@pytest.fixture(scope="module")
def geometry(built: dict[str, Any]) -> dict[str, Any]:  # noqa: F811
    result = build_network_geometry(
        built["paths"].net_file,
        built["net"],
        network_revision_id=REVISION,
        projection=built["projection"],
        sumo_version=built["version"],
    )
    return result.document


def test_document_validates_and_counts_match_arrays(geometry: dict[str, Any]) -> None:
    NetworkGeometry.model_validate(geometry)
    counts = geometry["counts"]
    assert counts["lanes"] == len(geometry["lanes"]) > 0
    assert counts["connections"] == len(geometry["connections"]) > 0
    assert counts["junctions"] == len(geometry["junctions"]) > 0
    assert counts["edges"] == len({lane["edgeId"] for lane in geometry["lanes"]})


def test_generated_from_is_the_checksum_of_the_net_file(
    built: dict[str, Any],  # noqa: F811
    geometry: dict[str, Any],
) -> None:
    assert geometry["generatedFrom"] == sha256_checksum(built["paths"].net_file.read_bytes())


def test_every_connection_resolves_to_lanes_and_a_junction(geometry: dict[str, Any]) -> None:
    lanes = {lane["laneId"] for lane in geometry["lanes"]}
    junctions = {j["junctionId"] for j in geometry["junctions"]}
    for conn in geometry["connections"]:
        assert conn["fromLaneId"] in lanes
        assert conn["toLaneId"] in lanes
        assert conn["junctionId"] in junctions
        assert conn["id"] == conn["viaLaneId"]


def test_lane_ids_follow_edge_and_index_and_coordinates_are_wgs84(geometry: dict[str, Any]) -> None:
    for lane in geometry["lanes"]:
        assert lane["laneId"] == f"{lane['edgeId']}_{lane['index']}"
        assert lane["widthMeters"] == 3.2  # attribute absent in this net.xml: SUMO default
        for lon, lat in lane["shape"]["coordinates"]:
            assert -117.1 < lon < -116.9 and 32.4 < lat < 32.6
            assert lon == round(lon, 7) and lat == round(lat, 7)
    west, south, east, north = geometry["bboxWgs84"]
    assert west < east and south < north


def test_allow_is_resolved_from_attributes_not_aliases(geometry: dict[str, Any]) -> None:
    canonical = set(CANONICAL_VCLASSES)
    for lane in geometry["lanes"]:
        assert set(lane["allow"]) <= canonical
        assert "passenger" in lane["allow"]
        assert "tram" not in lane["allow"]  # disallowed by the netconvert type defaults


def test_polygons_are_closed_and_signals_agree(geometry: dict[str, Any]) -> None:
    for junction in geometry["junctions"]:
        assert junction["signalized"] == (junction["tlsId"] is not None)
        shape = junction["shape"]
        if shape is not None:
            ring = shape["coordinates"][0]
            assert ring[0] == ring[-1] and len(ring) >= 4


def test_same_inputs_give_equal_documents(built: dict[str, Any], geometry: dict[str, Any]) -> None:  # noqa: F811
    again = build_network_geometry(
        built["paths"].net_file,
        built["net"],
        network_revision_id=REVISION,
        projection=built["projection"],
        sumo_version=built["version"],
    )
    assert again.document == geometry


# --- resolve_allow ----------------------------------------------------------------------------
def test_resolve_allow_cases() -> None:
    assert resolve_allow(None, None) == list(CANONICAL_VCLASSES)
    assert resolve_allow("bus passenger", None) == ["passenger", "bus"]  # canonical order
    assert resolve_allow("", None) == []
    assert "tram" not in resolve_allow(None, "tram rail")
    assert len(resolve_allow(None, "tram rail")) == len(CANONICAL_VCLASSES) - 2


def test_resolve_allow_rejects_an_alias_instead_of_dropping_it() -> None:
    with pytest.raises(PrepFailure) as error:
        resolve_allow(None, "public_transport")
    assert error.value.code == "MANIFEST_INVALID"


@given(st.sets(st.sampled_from(CANONICAL_VCLASSES)))
def test_property_allow_and_disallow_are_complements(blocked: set[str]) -> None:
    allowed = set(resolve_allow(None, " ".join(sorted(blocked))))
    assert allowed == set(CANONICAL_VCLASSES) - blocked
    assert set(resolve_allow(" ".join(sorted(blocked)), None)) == blocked


# --- polygons ---------------------------------------------------------------------------------
PROJECTION = Projection("+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs")


def test_degenerate_polygon_is_null_and_clockwise_input_is_made_counter_clockwise() -> None:
    assert _polygon([(497000.0, 3598000.0), (497001.0, 3598000.0)], PROJECTION) is None
    assert _polygon([(497000.0, 3598000.0)] * 5, PROJECTION) is None
    clockwise = [(497000.0, 3598000.0), (497000.0, 3598010.0), (497010.0, 3598010.0)]
    polygon = _polygon(clockwise, PROJECTION)
    assert polygon is not None
    ring = polygon["coordinates"][0]
    assert ring[0] == ring[-1]
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:], strict=False)) / 2
    assert area > 0 and math.isfinite(area)


@given(
    st.lists(
        st.tuples(
            st.floats(min_value=497000, max_value=498000, allow_nan=False),
            st.floats(min_value=3598000, max_value=3599000, allow_nan=False),
        ),
        max_size=12,
    )
)
def test_property_polygon_is_null_or_a_closed_ring_with_three_distinct_vertices(
    shape: list[tuple[float, float]],
) -> None:
    polygon = _polygon(shape, PROJECTION)
    if polygon is None:
        return
    ring = polygon["coordinates"][0]
    assert ring[0] == ring[-1]
    assert len({tuple(p) for p in ring}) >= 3
