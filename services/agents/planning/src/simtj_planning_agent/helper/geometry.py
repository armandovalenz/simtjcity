"""Edge geometry facts for the AI Helper (pure, derived only from the roads ``LineString``).

Every figure is computed in code from the stored positions, so a tool can return it as data and
the numeric guard accepts it. Length is the sum of great-circle segment lengths. A bend is an
interior position where the heading changes by more than ``BEND_THRESHOLD_DEGREES``; headings
come from a local equirectangular projection, which is accurate over one road segment.
"""

import math
from collections.abc import Sequence
from typing import Final

EARTH_RADIUS_M: Final = 6_371_008.8
BEND_THRESHOLD_DEGREES: Final = 30


def _finite_positions(coordinates: Sequence[Sequence[float]]) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for position in coordinates:
        if len(position) < 2:
            continue
        lon, lat = float(position[0]), float(position[1])
        if math.isfinite(lon) and math.isfinite(lat):
            out.append((lon, lat))
    return out


def _haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lat2 = math.radians(a[1]), math.radians(b[1])
    dlat = lat2 - lat1
    dlon = math.radians(b[0] - a[0])
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


def _heading(a: tuple[float, float], b: tuple[float, float]) -> float | None:
    """Heading in radians of a -> b on a local plane, ``None`` for a zero-length step."""
    dx = math.radians(b[0] - a[0]) * math.cos(math.radians((a[1] + b[1]) / 2))
    dy = math.radians(b[1] - a[1])
    if dx == 0 and dy == 0:
        return None
    return math.atan2(dx, dy)


def bend_angles(positions: Sequence[tuple[float, float]]) -> list[float]:
    """Absolute heading change in degrees (0..180) at each interior position."""
    steps = zip(positions, positions[1:], strict=False)
    headings = [h for a, b in steps if (h := _heading(a, b)) is not None]
    angles: list[float] = []
    for before, after in zip(headings, headings[1:], strict=False):
        turn = abs(math.degrees(after - before)) % 360
        angles.append(360 - turn if turn > 180 else turn)
    return angles


def edge_geometry_facts(coordinates: Sequence[Sequence[float]]) -> dict[str, float | int | bool]:
    """Geometry facts of one edge, or ``{}`` when the stored line has fewer than two positions."""
    positions = _finite_positions(coordinates)
    if len(positions) < 2:
        return {}
    length = sum(_haversine_m(a, b) for a, b in zip(positions, positions[1:], strict=False))
    angles = bend_angles(positions)
    bends = [a for a in angles if a > BEND_THRESHOLD_DEGREES]
    return {
        "lengthM": round(length, 1),
        "shapePointCount": len(positions),
        "bendCount": len(bends),
        "bendThresholdDegrees": BEND_THRESHOLD_DEGREES,
        "sharpestBendDegrees": round(max(angles, default=0.0), 1),
        "isStraight": not bends,
    }
