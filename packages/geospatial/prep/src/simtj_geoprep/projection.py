"""WGS84 <-> SUMO x/y projection over pyproj (Requirement 20).

No default projection exists: the caller always passes the recorded PROJ string.
Axis order is always ``(longitude, latitude)`` and ``(x, y)`` (``always_xy=True``).
"""

from __future__ import annotations

import math

from pyproj import CRS, Transformer
from pyproj.exceptions import CRSError, ProjError

from simtj_geoprep.errors import GeoValidationError

_WGS84_PROJ = "+proj=longlat +datum=WGS84 +no_defs"


def _finite(value: object, path: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise GeoValidationError("coordinate must be a number", path)
    number = float(value)
    if not math.isfinite(number):
        raise GeoValidationError("coordinate must be finite", path)
    return number


class Projection:
    """Explicit-projection converter. ``projection`` is kept exactly as given."""

    def __init__(self, projection: str) -> None:
        if not isinstance(projection, str) or not projection.strip():
            raise GeoValidationError("projection must be a non-empty string", "projection")
        try:
            target = CRS.from_user_input(projection)
            wgs84 = CRS.from_user_input(_WGS84_PROJ)
            self._forward = Transformer.from_crs(wgs84, target, always_xy=True)
            self._inverse = Transformer.from_crs(target, wgs84, always_xy=True)
        except (CRSError, ProjError) as error:
            raise GeoValidationError("projection cannot be parsed", "projection") from error
        self.projection = projection

    def to_local(self, lon: float, lat: float) -> tuple[float, float]:
        lon_f, lat_f = _finite(lon, "lon"), _finite(lat, "lat")
        x, y = self._forward.transform(lon_f, lat_f)
        return self._result(x, y)

    def to_wgs84(self, x: float, y: float) -> tuple[float, float]:
        x_f, y_f = _finite(x, "x"), _finite(y, "y")
        lon, lat = self._inverse.transform(x_f, y_f)
        return self._result(lon, lat)

    @staticmethod
    def _result(a: float, b: float) -> tuple[float, float]:
        if not (math.isfinite(a) and math.isfinite(b)):
            raise GeoValidationError("coordinate is outside the projection domain", "coordinate")
        return a, b
