import json

import pytest
from hypothesis import given
from hypothesis import strategies as st
from pyproj import Geod

from simtj_geoprep.boundary import (
    BoxExtent,
    box_from_polygon,
    buffer_box,
    canonical_box_bytes,
    canonical_box_polygon,
    verify_boundary,
)
from simtj_geoprep.errors import GeoValidationError

GEOD = Geod(ellps="WGS84")
BOX = BoxExtent(west=-117.0, south=32.5, east=-116.99, north=32.51)


def test_buffer_moves_each_side_out_by_the_requested_distance() -> None:
    buffered = buffer_box(BOX, 300)
    mid_lat = (BOX.south + BOX.north) / 2
    mid_lon = (BOX.west + BOX.east) / 2
    _, _, west = GEOD.inv(BOX.west, mid_lat, buffered.west, mid_lat)
    _, _, east = GEOD.inv(BOX.east, mid_lat, buffered.east, mid_lat)
    _, _, north = GEOD.inv(mid_lon, BOX.north, mid_lon, buffered.north)
    _, _, south = GEOD.inv(mid_lon, BOX.south, mid_lon, buffered.south)
    for distance in (west, east, north, south):
        assert distance == pytest.approx(300.0, abs=0.01)
    assert buffered.west < BOX.west and buffered.east > BOX.east
    assert buffered.south < BOX.south and buffered.north > BOX.north


def test_zero_buffer_keeps_the_box() -> None:
    assert buffer_box(BOX, 0) == BOX


@pytest.mark.parametrize("bad", [-1, float("nan"), float("inf"), True, "300"])
def test_invalid_buffer_rejected(bad: object) -> None:
    with pytest.raises(GeoValidationError) as info:
        buffer_box(BOX, bad)  # type: ignore[arg-type]
    assert info.value.code == "VALIDATION_ERROR"
    assert info.value.path == "bufferMeters"


def test_box_with_inverted_bounds_rejected() -> None:
    with pytest.raises(GeoValidationError):
        BoxExtent(west=-116.0, south=32.5, east=-117.0, north=32.6)


def test_canonical_bytes_are_sorted_compact_and_newline_terminated() -> None:
    data = canonical_box_bytes(BOX)
    assert data == (
        b'{"coordinates":[[[-117,32.5],[-116.99,32.5],[-116.99,32.51],[-117,32.51],[-117,32.5]]],'
        b'"type":"Polygon"}\n'
    )


def test_verify_accepts_any_ring_orientation_and_start_corner() -> None:
    ring = canonical_box_polygon(BOX)["coordinates"][0]
    reversed_ring = [ring[0], *reversed(ring[:-1])]
    rotated = [ring[2], ring[3], ring[0], ring[1], ring[2]]
    for variant in (reversed_ring, rotated):
        data = json.dumps({"type": "Polygon", "coordinates": [variant]}).encode()
        verify_boundary(data, BOX)


def test_verify_rejects_a_different_box() -> None:
    other = BoxExtent(west=-117.0, south=32.5, east=-116.98, north=32.51)
    with pytest.raises(GeoValidationError) as info:
        verify_boundary(canonical_box_bytes(other), BOX)
    assert info.value.path == "boundary"


@pytest.mark.parametrize(
    "data",
    [b"not json", b"\xff\xfe", b"[]", b'{"type":"Point","coordinates":[0,0]}'],
)
def test_verify_rejects_malformed_documents(data: bytes) -> None:
    with pytest.raises(GeoValidationError):
        verify_boundary(data, BOX)


def test_non_axis_aligned_polygon_rejected() -> None:
    skew = {"type": "Polygon", "coordinates": [[[0, 0], [2, 1], [2, 3], [0, 2], [0, 0]]]}
    with pytest.raises(GeoValidationError):
        box_from_polygon(skew)


LON = st.floats(min_value=-117.2, max_value=-116.8, allow_nan=False, allow_infinity=False)
LAT = st.floats(min_value=32.3, max_value=32.7, allow_nan=False, allow_infinity=False)


@given(
    lon=LON,
    lat=LAT,
    width=st.floats(min_value=0.001, max_value=0.05),
    height=st.floats(min_value=0.001, max_value=0.05),
    meters=st.integers(min_value=0, max_value=2000),
)
def test_buffer_contains_original_and_canonical_bytes_round_trip(
    lon: float, lat: float, width: float, height: float, meters: int
) -> None:
    box = BoxExtent(west=lon, south=lat, east=lon + width, north=lat + height)
    buffered = buffer_box(box, meters)
    assert buffered.west <= box.west and buffered.east >= box.east
    assert buffered.south <= box.south and buffered.north >= box.north
    data = canonical_box_bytes(buffered)
    verify_boundary(data, buffered)
    assert canonical_box_bytes(box_from_polygon(json.loads(data))) == data


def test_regression_zero_buffer_at_lat_32_7_contains_and_equals_the_input() -> None:
    # Fixed Hypothesis counterexample (lat=32.7, buffer meters=0): the buffered box must
    # contain the original, and with a zero buffer it must equal the input.
    box = BoxExtent(west=-117.0, south=32.7, east=-116.999, north=32.701)
    buffered = buffer_box(box, 0)
    assert buffered.west <= box.west and buffered.east >= box.east
    assert buffered.south <= box.south and buffered.north >= box.north
    assert buffered == box
