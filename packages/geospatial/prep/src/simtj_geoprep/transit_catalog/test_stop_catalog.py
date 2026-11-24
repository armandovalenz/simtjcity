"""Transit stop catalog (DC-48): placement, determinism, immutability and the reader.

All inputs are SYNTHETIC lines invented here; no Ruta 664 data is in git.
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

import pytest
from hypothesis import assume, given
from hypothesis import strategies as st
from simtj_contracts import CATALOG_STOP_ID_PATTERN, TRANSIT_STOP_CATALOG_VERSION_PATTERN

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.projection import Projection
from simtj_geoprep.settings import EPSG_32611_PROJ
from simtj_geoprep.transit_catalog import stop_catalog as sc
from simtj_geoprep.transit_catalog.original import sha256_of
from simtj_geoprep.transit_display import serialize

PROJECTION = Projection(EPSG_32611_PROJ)
CATALOG = "transit-catalog-0123456789ab"
SPACINGS = st.integers(min_value=100, max_value=2000)


def _original(lines: dict[str, list[list[float]]], **overrides: Any) -> bytes:
    document: dict[str, Any] = {
        "type": "FeatureCollection",
        "catalogVersion": CATALOG,
        "attribution": "SYNTHETIC test lines",
        "license": {
            "drawnRoutes": "synthetic",
            "osmDerived": "ODbL-1.0",
            "redistribution": "NOT_CLEARED",
        },
        "retrievedAt": "2026-01-01T00:00:00.000Z",
        "features": [
            {
                "type": "Feature",
                "properties": {"catalogRouteId": rid, "name": rid, "orientation": "as_drawn"},
                "geometry": {"type": "LineString", "coordinates": coords},
            }
            for rid, coords in sorted(lines.items())
        ],
    }
    document.update(overrides)
    return serialize(document)


def _east_line(metres: float, lat: float = 32.52, lon: float = -117.03) -> list[list[float]]:
    x, y = PROJECTION.to_local(lon, lat)
    end = PROJECTION.to_wgs84(x + metres, y)
    return [[lon, lat], [round(end[0], 7), round(end[1], 7)]]


# --- stop_distances: the placement rule ------------------------------------------------------


@pytest.mark.parametrize(
    ("length", "spacing", "expected"),
    [
        (1000.0, 500, [0.0, 500.0, 1000.0]),  # the end coincides with a regular stop
        (1200.0, 500, [0.0, 500.0, 1200.0]),  # last gap 200 < 250: drop 1000, end at 1200
        (1300.0, 500, [0.0, 500.0, 1000.0, 1300.0]),  # last gap 300 >= 250: keep
        (1250.0, 500, [0.0, 500.0, 1000.0, 1250.0]),  # exactly spacing/2: keep
        (1249.999, 500, [0.0, 500.0, 1249.999]),  # just under spacing/2: replace the last
        (300.0, 500, [0.0, 300.0]),  # shorter than a spacing, at least half of it
        (249.0, 500, [0.0]),  # shorter than half: a single stop
    ],
)
def test_stop_distances_examples(length: float, spacing: int, expected: list[float]) -> None:
    assert sc.stop_distances(length, spacing) == pytest.approx(expected)


def test_stop_distances_reject_non_positive_input() -> None:
    with pytest.raises(ValueError):
        sc.stop_distances(0.0, 500)
    with pytest.raises(ValueError):
        sc.stop_distances(100.0, 0)


@given(length=st.floats(min_value=1.0, max_value=200_000.0), spacing=SPACINGS)
def test_property_stop_spacing(length: float, spacing: int) -> None:
    """Property (DC-48 stop catalog; no spec Property number yet). Validates: DC-48.
    FOR ALL line lengths and spacings, the first stop is at 0, the last at the
    (rounded) line end, every gap but the last is exactly the spacing, and the last gap is at
    least half the spacing (a line shorter than that has the single stop at 0)."""
    distances = sc.stop_distances(length, spacing)
    end = round(length, 3)
    assert distances[0] == 0.0
    if len(distances) == 1:
        assert end < spacing / 2
        return
    assert distances[-1] == pytest.approx(end, abs=1e-6)
    gaps = [b - a for a, b in zip(distances, distances[1:], strict=False)]
    assert all(g == pytest.approx(spacing, abs=1e-6) for g in gaps[:-1])
    assert gaps[-1] >= spacing / 2 - 1e-6
    assert gaps[-1] < 1.5 * spacing + 1e-6
    assert all(b > a for a, b in zip(distances, distances[1:], strict=False))


@given(
    start=st.tuples(
        st.floats(min_value=-117.1, max_value=-116.9), st.floats(min_value=32.4, max_value=32.6)
    ),
    steps=st.lists(
        st.tuples(
            st.floats(min_value=-800, max_value=800), st.floats(min_value=-800, max_value=800)
        ),
        min_size=1,
        max_size=12,
    ),
    spacing=SPACINGS,
)
def test_property_placed_stops_lie_on_the_line_and_follow_the_spacing(
    start: tuple[float, float], steps: list[tuple[float, float]], spacing: int
) -> None:
    """Property (DC-48 stop catalog; no spec Property number yet). Validates: DC-48.
    FOR ALL polylines, stops sit at the first and last vertex, within a centimetre
    of the line, with ``distanceAlongMeters`` rising by the spacing except for the last gap."""
    x, y = PROJECTION.to_local(*start)
    coords = [list(start)]
    for dx, dy in steps:
        x, y = x + dx, y + dy
        lon, lat = PROJECTION.to_wgs84(x, y)
        coords.append([round(lon, 7), round(lat, 7)])
    deduped = [c for i, c in enumerate(coords) if i == 0 or c != coords[i - 1]]
    assume(len(deduped) >= 2)
    assume(math.dist(PROJECTION.to_local(*deduped[0]), PROJECTION.to_local(*deduped[-1])) > 0.05)
    stops = sc.place_route_stops(deduped, PROJECTION, spacing)
    assert stops[0].terminal and stops[-1].terminal
    assert [s.terminal for s in stops[1:-1]] == [False] * max(0, len(stops) - 2)
    assert (stops[0].lon, stops[0].lat) == pytest.approx(tuple(deduped[0]), abs=2e-7)
    if len(stops) > 1:
        assert (stops[-1].lon, stops[-1].lat) == pytest.approx(tuple(deduped[-1]), abs=2e-7)
    deltas = [
        b.distance_along_meters - a.distance_along_meters
        for a, b in zip(stops, stops[1:], strict=False)
    ]
    assert all(d == pytest.approx(spacing, abs=1e-3) for d in deltas[:-1])
    if deltas:
        assert deltas[-1] >= spacing / 2 - 1e-3
    assert [s.sequence for s in stops] == list(range(len(stops)))


# --- build: determinism, content addressing ---------------------------------------------------


def test_build_is_deterministic_and_content_addressed() -> None:
    original = _original({"a": _east_line(1800), "b": _east_line(900, lat=32.521)})
    first, second = sc.build_stop_catalog(original, 500), sc.build_stop_catalog(original, 500)
    assert first == second
    assert re.fullmatch(TRANSIT_STOP_CATALOG_VERSION_PATTERN, first.version)
    assert (first.route_count, first.stop_count) == (2, 5 + 3)
    # Spacing, geometry and the route catalog version each change the version.
    assert sc.build_stop_catalog(original, 400).version != first.version
    moved = _original({"a": _east_line(1801), "b": _east_line(900, lat=32.521)})
    assert sc.build_stop_catalog(moved, 500).version != first.version
    other = _original(
        {"a": _east_line(1800), "b": _east_line(900, lat=32.521)},
        catalogVersion="transit-catalog-ba9876543210",
    )
    assert sc.build_stop_catalog(other, 500).version != first.version
    # createdAt is metadata: it changes the manifest but never the version or the stops.
    later = sc.build_stop_catalog(original, 500, created_at="2027-02-03T04:05:06.789Z")
    assert (later.version, later.stops_bytes) == (first.version, first.stops_bytes)
    assert later.manifest_bytes != first.manifest_bytes


def test_build_labels_every_stop_synthetic_and_records_provenance() -> None:
    docs = sc.build_stop_catalog(_original({"a": _east_line(1800)}), 500)
    manifest = json.loads(docs.manifest_bytes)
    assert manifest["dataLabel"] == "SYNTHETIC_STOPS" == json.loads(docs.stops_bytes)["dataLabel"]
    assert manifest["routeCatalogVersion"] == CATALOG
    assert manifest["license"]["redistribution"] == "NOT_CLEARED"
    assert manifest["files"] == [
        {
            "name": "stops.geojson",
            "checksum": sha256_of(docs.stops_bytes),
            "bytes": len(docs.stops_bytes),
        }
    ]
    assert manifest["createdAt"] == "2026-01-01T00:00:00.000Z"
    for feature in json.loads(docs.stops_bytes)["features"]:
        stop_id = feature["properties"]["stopId"]
        assert re.fullmatch(CATALOG_STOP_ID_PATTERN, stop_id)
        assert stop_id == f"cstop-a-{feature['properties']['sequence']:03d}"
        lon, lat = feature["geometry"]["coordinates"]
        assert -117.2 < lon < -116.0 and 32.2 < lat < 32.65  # [longitude, latitude]


def test_build_rejects_bad_input() -> None:
    original = _original({"a": _east_line(1800)})
    for spacing in (99, 2001):
        with pytest.raises(ValueError, match="spacing"):
            sc.build_stop_catalog(original, spacing)
    with pytest.raises(PrepFailure) as invalid_id:
        sc.build_stop_catalog(_original({"bad id": _east_line(900)}), 500)
    assert invalid_id.value.code == "STOP_CATALOG_INVALID"
    with pytest.raises(PrepFailure) as too_long:
        sc.build_stop_catalog(_original({"a": _east_line(250_000)}), 500)
    assert too_long.value.code == "STOP_CATALOG_INVALID"
    no_date = json.loads(original)
    no_date["retrievedAt"] = None
    with pytest.raises(PrepFailure, match="createdAt"):
        sc.build_stop_catalog(serialize(no_date), 500)


# --- write: never overwrite -------------------------------------------------------------------


def test_write_is_idempotent_and_never_overwrites(tmp_path: Path) -> None:
    docs = sc.build_stop_catalog(_original({"a": _east_line(1800)}), 500)
    path, created = sc.write_stop_catalog(docs, tmp_path)
    assert created and path == tmp_path / docs.version
    assert sc.write_stop_catalog(docs, tmp_path) == (path, False)
    (path / "stops.geojson").write_bytes(b"{}")
    with pytest.raises(PrepFailure) as conflict:
        sc.write_stop_catalog(docs, tmp_path)
    assert conflict.value.code == "STOP_CATALOG_VERSION_CONFLICT"
    assert (path / "stops.geojson").read_bytes() == b"{}"  # untouched


def test_cli_writes_a_catalog_from_the_original_routes_file(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    catalog = tmp_path / CATALOG
    (catalog / "original").mkdir(parents=True)
    (catalog / "original" / "routes.geojson").write_bytes(_original({"a": _east_line(1800)}))
    argv = ["build", "--catalog", str(catalog), "--out-root", str(tmp_path / "out")]
    assert sc.main(argv) == 0
    assert "created" in capsys.readouterr().out
    assert sc.main(argv) == 0
    assert "exists (identical)" in capsys.readouterr().out
    assert sc.main([*argv[:-2], "--out-root", str(tmp_path / "out"), "--spacing-meters", "50"]) == 2


# --- reader -----------------------------------------------------------------------------------


def _docs(spacing: int = 500) -> sc.StopCatalogDocs:
    return sc.build_stop_catalog(
        _original({"a": _east_line(1800), "b": _east_line(900, lat=32.521)}), spacing
    )


def _rewrite_stops(docs: sc.StopCatalogDocs, edit: Any) -> tuple[bytes, bytes]:
    """Edit ``stops.geojson`` and keep the manifest checksum consistent, so the reader's own
    rules (not the checksum) are what reject it."""
    stops = json.loads(docs.stops_bytes)
    edit(stops)
    stops_bytes = serialize(stops)
    manifest = json.loads(docs.manifest_bytes)
    manifest["files"][0].update(checksum=sha256_of(stops_bytes), bytes=len(stops_bytes))
    return serialize(manifest), stops_bytes


def test_reader_round_trips_a_built_catalog() -> None:
    docs = _docs()
    catalog = sc.read_stop_catalog(
        docs.manifest_bytes,
        docs.stops_bytes,
        expected_version=docs.version,
        expected_route_catalog_version=CATALOG,
    )
    assert (catalog.version, catalog.spacing_meters) == (docs.version, 500)
    assert sorted(catalog.stops_by_route) == ["a", "b"]
    assert [s.sequence for s in catalog.stops_by_route["a"]] == [0, 1, 2, 3, 4]
    assert [s.terminal for s in catalog.stops_by_route["a"]] == [True, False, False, False, True]


@pytest.mark.parametrize(
    "edit",
    [
        lambda d: d["features"][1]["properties"].update(sequence=7),
        lambda d: d["features"][1]["properties"].update(stopId="cstop-b-001"),
        lambda d: d["features"][1]["properties"].update(distanceAlongMeters=0.0),
        lambda d: d["features"][1]["properties"].update(terminal=True),
        lambda d: d["features"][0]["properties"].update(terminal=False),
        lambda d: d["features"].pop(),
    ],
    ids=[
        "sequence-gap",
        "id-mismatch",
        "distance-not-rising",
        "extra-terminal",
        "no-terminal",
        "count",
    ],
)
def test_reader_rejects_a_catalog_that_breaks_a_producer_rule(edit: Any) -> None:
    manifest, stops = _rewrite_stops(_docs(), edit)
    with pytest.raises(PrepFailure) as failure:
        sc.read_stop_catalog(manifest, stops)
    assert failure.value.code == "STOP_CATALOG_INVALID"


def test_reader_rejects_checksum_version_and_route_catalog_mismatches() -> None:
    docs = _docs()
    cases: list[dict[str, Any]] = [
        {"stops_bytes": docs.stops_bytes + b" "},
        {"expected_version": "transit-stops-ffffffffffff"},
        {"expected_route_catalog_version": "transit-catalog-ba9876543210"},
        {"manifest_bytes": b"{}"},
        {"stops_bytes": b"not json"},
    ]
    for override in cases:
        args = {"manifest_bytes": docs.manifest_bytes, "stops_bytes": docs.stops_bytes} | override
        with pytest.raises(PrepFailure) as failure:
            sc.read_stop_catalog(
                args["manifest_bytes"],
                args["stops_bytes"],
                expected_version=args.get("expected_version"),
                expected_route_catalog_version=args.get("expected_route_catalog_version"),
            )
        assert failure.value.code == "STOP_CATALOG_INVALID"


def test_reader_never_echoes_payload_or_paths() -> None:
    with pytest.raises(PrepFailure) as failure:
        sc.read_stop_catalog(b'{"secret": "token-123"}', b"{}")
    assert "token-123" not in str(failure.value)
    assert "/" not in str(failure.value)


def test_stop_ids_embed_route_and_sequence_beyond_three_digits() -> None:
    assert sc.stop_id_for("a", 7) == "cstop-a-007"
    assert sc.stop_id_for("a", 1234) == "cstop-a-1234"
