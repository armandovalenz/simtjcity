import math

import pytest
from hypothesis import given
from hypothesis import strategies as st
from pyproj import Geod

from simtj_geoprep.errors import GeoValidationError
from simtj_geoprep.projection import Projection
from simtj_geoprep.settings import EPSG_32611_PROJ

GEOD = Geod(ellps="WGS84")
# Zona Río area, with margin for the buffered extract.
LON = st.floats(min_value=-117.05, max_value=-116.85, allow_nan=False, allow_infinity=False)
LAT = st.floats(min_value=32.45, max_value=32.55, allow_nan=False, allow_infinity=False)


def test_known_point_converts_to_epsg_32611() -> None:
    x, y = Projection(EPSG_32611_PROJ).to_local(-117.0, 32.5)
    # -117 is 3 degrees west of the zone 11 central meridian (-117): exactly 500000 m easting.
    assert x == pytest.approx(500000.0, abs=1e-6)
    assert 3_595_000 < y < 3_597_000


@pytest.mark.parametrize("bad", ["", "   ", "not a projection"])
def test_unparsable_projection_rejected(bad: str) -> None:
    with pytest.raises(GeoValidationError) as info:
        Projection(bad)
    assert info.value.code == "VALIDATION_ERROR"
    assert info.value.path == "projection"


def test_projection_has_no_default() -> None:
    with pytest.raises(TypeError):
        Projection()  # type: ignore[call-arg]


def test_projection_property_is_input_unchanged() -> None:
    assert Projection(EPSG_32611_PROJ).projection == EPSG_32611_PROJ


@pytest.mark.parametrize("bad", [math.nan, math.inf, -math.inf, "1", None, True])
def test_non_finite_or_non_number_rejected(bad: object) -> None:
    p = Projection(EPSG_32611_PROJ)
    with pytest.raises(GeoValidationError):
        p.to_local(bad, 32.5)  # type: ignore[arg-type]
    with pytest.raises(GeoValidationError):
        p.to_local(-117.0, bad)  # type: ignore[arg-type]
    with pytest.raises(GeoValidationError):
        p.to_wgs84(bad, 3_000_000.0)  # type: ignore[arg-type]
    with pytest.raises(GeoValidationError):
        p.to_wgs84(500000.0, bad)  # type: ignore[arg-type]


@given(lon=LON, lat=LAT)
def test_property_15_round_trip_within_one_centimetre(lon: float, lat: float) -> None:
    """Property 15: WGS84 -> SUMO x/y -> WGS84 round trip within 0.01 m (Python).

    Validates: Requirements 20.3, 20.5
    """
    p = Projection(EPSG_32611_PROJ)
    x, y = p.to_local(lon, lat)
    lon2, lat2 = p.to_wgs84(x, y)
    _, _, distance = GEOD.inv(lon, lat, lon2, lat2)
    assert distance <= 0.01
