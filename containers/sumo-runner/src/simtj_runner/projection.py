"""SUMO local x/y <-> WGS84 (design "Trajectories", requirement 12.2).

``SumoProjection`` wraps ``simtj_geoprep.projection.Projection`` with the projection string of
the network revision manifest and the ``netOffset`` of the candidate network's ``<location>``
(which the Patch_Applier proved equal to the base). SUMO's local coordinates are the projected
ones plus ``netOffset``, so ``to_wgs84`` subtracts it first. There is no default projection and
no default offset.
"""

from __future__ import annotations

import math

from simtj_geoprep.errors import GeoValidationError
from simtj_geoprep.projection import Projection


def parse_net_offset(text: str) -> tuple[float, float]:
    """``"0.00,0.00"`` -> ``(0.0, 0.0)``, the ``netOffset`` attribute of ``<location>``."""
    parts = text.split(",")
    if len(parts) != 2:
        raise GeoValidationError("netOffset must be two numbers", "netOffset")
    try:
        x, y = float(parts[0]), float(parts[1])
    except ValueError as error:
        raise GeoValidationError("netOffset must be two numbers", "netOffset") from error
    if not (math.isfinite(x) and math.isfinite(y)):
        raise GeoValidationError("netOffset must be finite", "netOffset")
    return x, y


class SumoProjection:
    """Convert between SUMO local ``(x, y)`` and WGS84 ``(longitude, latitude)``."""

    def __init__(self, projection: str, net_offset: tuple[float, float]) -> None:
        self._projection = Projection(projection)
        self.net_offset = net_offset

    @property
    def projection(self) -> str:
        return self._projection.projection

    def to_wgs84(self, x: float, y: float) -> tuple[float, float]:
        """Inverse projection of ``(x - offX, y - offY)`` as ``(lon, lat)``."""
        return self._projection.to_wgs84(x - self.net_offset[0], y - self.net_offset[1])

    def to_sumo(self, lon: float, lat: float) -> tuple[float, float]:
        """Forward projection of ``(lon, lat)`` plus the offset, as SUMO ``(x, y)``."""
        x, y = self._projection.to_local(lon, lat)
        return x + self.net_offset[0], y + self.net_offset[1]


def normalize_heading(sumo_angle: float) -> float:
    """SUMO's ``angle`` is already a navigation bearing (0 = north, clockwise), so no axis
    conversion is needed: round to 2 decimals, then fold 360 to 0. The result is in [0, 360)."""
    if not math.isfinite(sumo_angle):
        raise ValueError("heading must be finite")
    folded = round(sumo_angle, 2) % 360.0
    return 0.0 if folded == 0.0 else folded
