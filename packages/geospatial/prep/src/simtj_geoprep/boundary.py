"""Study-area boundary handling: the Buffered_Boundary and boundary byte verification.

Requirements 2.2 (buffer before extraction) and 1.9 (canonical boundary bytes). The canonical
bytes mirror ``canonicalBoxBytes`` of ``@simtj/geospatial``: a counterclockwise ring from the
south-west corner, RFC 8785-style canonical JSON (sorted keys, no whitespace) plus ``\\n``.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from typing import Any

from pyproj import Geod

from simtj_geoprep.errors import GeoValidationError

_GEOD = Geod(ellps="WGS84")
_MAX_INTEGER_FLOAT = 1e21  # below this, ECMAScript prints integral numbers without a fraction


@dataclass(frozen=True)
class BoxExtent:
    """Axis-aligned WGS84 box in degrees. Longitude is x, latitude is y."""

    west: float
    south: float
    east: float
    north: float

    def __post_init__(self) -> None:
        for name in ("west", "south", "east", "north"):
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise GeoValidationError("box bound must be a number", name)
            if not math.isfinite(value):
                raise GeoValidationError("box bound must be finite", name)
        if not -180.0 <= self.west < self.east <= 180.0:
            raise GeoValidationError(
                "box longitudes must satisfy -180 <= west < east <= 180", "box"
            )
        if not -90.0 <= self.south < self.north <= 90.0:
            raise GeoValidationError("box latitudes must satisfy -90 <= south < north <= 90", "box")

    def contains(self, lon: float, lat: float) -> bool:
        """True when the position is inside the box or on its boundary."""
        return self.west <= lon <= self.east and self.south <= lat <= self.north


def buffer_box(box: BoxExtent, buffer_meters: float) -> BoxExtent:
    """Move each side outward by ``buffer_meters``; the result is still a box (Requirement 2.2).

    Each side moves along the geodesic that leaves its midpoint perpendicular to the side
    (``pyproj.Geod.fwd``), so the offset is metric rather than a fixed number of degrees.
    """
    if isinstance(buffer_meters, bool) or not isinstance(buffer_meters, (int, float)):
        raise GeoValidationError("buffer must be a number", "bufferMeters")
    if not math.isfinite(buffer_meters) or buffer_meters < 0:
        raise GeoValidationError("buffer must be a finite, non-negative distance", "bufferMeters")
    if buffer_meters == 0:
        return box
    mid_lon = (box.west + box.east) / 2.0
    mid_lat = (box.south + box.north) / 2.0
    west, _, _ = _GEOD.fwd(box.west, mid_lat, 270.0, buffer_meters)
    east, _, _ = _GEOD.fwd(box.east, mid_lat, 90.0, buffer_meters)
    _, north, _ = _GEOD.fwd(mid_lon, box.north, 0.0, buffer_meters)
    _, south, _ = _GEOD.fwd(mid_lon, box.south, 180.0, buffer_meters)
    # Containment guarantee: floating-point error in the geodesic move must never shrink a side
    # inward of the original, so every side is clamped to at least the input box.
    try:
        return BoxExtent(
            west=min(west, box.west),
            south=min(max(south, -90.0), box.south),
            east=max(east, box.east),
            north=max(min(north, 90.0), box.north),
        )
    except GeoValidationError as error:
        raise GeoValidationError("buffered box leaves the valid WGS84 range", "box") from error


def _canonical_number(value: float) -> str:
    # Match ECMAScript Number->string for the coordinate range: integral values have no ".0".
    if isinstance(value, int):
        return str(value)
    if value.is_integer() and abs(value) < _MAX_INTEGER_FLOAT:
        return str(int(value))
    return repr(value)


def _canonical_json(value: Any) -> str:
    if isinstance(value, dict):
        items = (
            f"{json.dumps(k, ensure_ascii=False)}:{_canonical_json(value[k])}"
            for k in sorted(value)
        )
        return "{" + ",".join(items) + "}"
    if isinstance(value, list):
        return "[" + ",".join(_canonical_json(v) for v in value) + "]"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return _canonical_number(value)
    return json.dumps(value, ensure_ascii=False)


def canonical_box_polygon(box: BoxExtent) -> dict[str, Any]:
    """Counterclockwise from the south-west corner: ``[[w,s],[e,s],[e,n],[w,n],[w,s]]``."""
    w, s, e, n = box.west, box.south, box.east, box.north
    return {"type": "Polygon", "coordinates": [[[w, s], [e, s], [e, n], [w, n], [w, s]]]}


def canonical_box_bytes(box: BoxExtent) -> bytes:
    """UTF-8 canonical JSON of the canonical box plus a trailing newline."""
    return (_canonical_json(canonical_box_polygon(box)) + "\n").encode("utf-8")


def box_from_polygon(polygon: object) -> BoxExtent:
    """Read an Axis_Aligned_Box polygon (one closed 5-position ring) into a ``BoxExtent``."""
    if not isinstance(polygon, dict) or polygon.get("type") != "Polygon":
        raise GeoValidationError("boundary must be a GeoJSON Polygon", "boundary")
    rings = polygon.get("coordinates")
    if not isinstance(rings, list) or len(rings) != 1 or not isinstance(rings[0], list):
        raise GeoValidationError("boundary must have exactly one ring", "boundary.coordinates")
    ring = rings[0]
    if len(ring) != 5 or ring[0] != ring[4]:
        raise GeoValidationError(
            "boundary ring must be closed with 5 positions", "boundary.coordinates"
        )
    lons: list[float] = []
    lats: list[float] = []
    for position in ring:
        if not isinstance(position, list) or len(position) != 2:
            raise GeoValidationError(
                "position must be [longitude, latitude]", "boundary.coordinates"
            )
        lon, lat = position
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in (lon, lat)):
            raise GeoValidationError("position must be numeric", "boundary.coordinates")
        lons.append(float(lon))
        lats.append(float(lat))
    box = BoxExtent(west=min(lons), south=min(lats), east=max(lons), north=max(lats))
    for i in range(4):
        # Exactly one axis changes on every side of an axis-aligned box.
        if (lons[i] != lons[i + 1]) == (lats[i] != lats[i + 1]):
            raise GeoValidationError("boundary must be an axis-aligned box", "boundary.coordinates")
    return box


def verify_boundary(data: bytes, expected: BoxExtent) -> None:
    """Fail unless ``data`` is the boundary ``expected`` by canonical bytes (Requirement 2.10).

    The stored document is parsed and re-canonicalized first, so ring orientation and start
    corner do not matter, but any other difference in the box does.
    """
    try:
        stored = box_from_polygon(json.loads(data.decode("utf-8")))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise GeoValidationError("boundary is not valid JSON", "boundary") from error
    if canonical_box_bytes(stored) != canonical_box_bytes(expected):
        raise GeoValidationError("boundary does not match the expected study area box", "boundary")
