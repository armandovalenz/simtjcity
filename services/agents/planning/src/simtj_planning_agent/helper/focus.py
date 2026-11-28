"""Map focus helpers for the AI Helper (pure): areas, distances, street names, congestion class.
Everything here is deterministic and derived from the roads document and the request, so a tool can
return the figures as data and the numeric guard accepts them.
"""

import math
import re
import unicodedata
from collections.abc import Sequence
from typing import Final

from simtj_planning_agent.helper.geometry import _haversine_m

type Position = tuple[float, float]  # (longitude, latitude), WGS84
type Bounds = tuple[float, float, float, float]  # (west, south, east, north)

DEFAULT_RADIUS_M: Final = 250
MIN_RADIUS_M: Final = 25
MAX_RADIUS_M: Final = 1000
COORDINATE_DECIMALS: Final = 5

# The congestion layer's four classes on whole-run mean ``occupancyPercent``. The same breakpoints
# as ``DEFAULT_CONGESTION_RAMP`` in ``packages/playback/src/congestion-ramp.ts`` (hypotheses, A-18);
# a change there needs the same change here. The tool returns the class, never the thresholds.
CONGESTION_CLASSES: Final = (("free", 0.0), ("moderate", 2.0), ("heavy", 10.0), ("congested", 25.0))
NO_DATA: Final = "noData"


def congestion_class(occupancy_percent: float | None) -> str:
    """The overlay class holding ``occupancy_percent``; ``noData`` for a missing value."""
    if occupancy_percent is None or not math.isfinite(occupancy_percent):
        return NO_DATA
    name = CONGESTION_CLASSES[0][0]
    for class_name, lower in CONGESTION_CLASSES[1:]:
        if occupancy_percent >= lower:
            name = class_name
    return name


def congestion_rank(class_name: str) -> int:
    """0 for ``noData``, then 1 (free) to 4 (congested)."""
    names = [c for c, _ in CONGESTION_CLASSES]
    return names.index(class_name) + 1 if class_name in names else 0


def valid_position(raw: Sequence[float] | None) -> Position | None:
    if raw is None or len(raw) < 2:
        return None
    lon, lat = float(raw[0]), float(raw[1])
    if not (math.isfinite(lon) and math.isfinite(lat)):
        return None
    return (lon, lat)


def distance_m(a: Position, b: Position) -> float:
    return _haversine_m(a, b)


def rounded(position: Position) -> list[float]:
    return [round(position[0], COORDINATE_DECIMALS), round(position[1], COORDINATE_DECIMALS)]


def in_bounds(position: Position, bounds: Bounds) -> bool:
    west, south, east, north = bounds
    return west <= position[0] <= east and south <= position[1] <= north


class FocusArea:
    """The request focus as a search area: its bounds, or a circle around its centre.
    With bounds and no radius the area is the bounds. With a radius it is that circle, further
    limited to the bounds when there are some. With neither it is a default-radius circle.
    """

    def __init__(self, center: Position, bounds: Bounds | None, radius_m: int | None) -> None:
        self.center = center
        self._bounds = bounds
        self._radius = radius_m if radius_m is not None else (None if bounds else DEFAULT_RADIUS_M)

    def contains(self, position: Position) -> bool:
        if self._bounds is not None and not in_bounds(position, self._bounds):
            return False
        return self._radius is None or distance_m(self.center, position) <= self._radius

    @property
    def radius_m(self) -> int | None:
        return self._radius


_NON_WORD: Final = re.compile(r"[^0-9a-z]+")


def normalize_name(text: str) -> str:
    """Case- and accent-insensitive form of a street name: ``Cuauhtémoc`` -> ``cuauhtemoc``."""
    folded = unicodedata.normalize("NFKD", text).casefold()
    stripped = "".join(c for c in folded if not unicodedata.combining(c))
    return _NON_WORD.sub(" ", stripped).strip()


def name_matches(query: str, name: str) -> bool:
    """Every word of the query is inside the normalized name (word order does not matter)."""
    words = normalize_name(query).split()
    target = normalize_name(name)
    return bool(words) and all(w in target for w in words)
