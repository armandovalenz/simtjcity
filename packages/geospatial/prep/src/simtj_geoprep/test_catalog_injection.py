"""Catalog route injection (DC-48) on the real Zona Río reference network.

The network is the committed fixture. The catalog is a tiny SYNTHETIC one this file authors from
the network's own streets: there is no Ruta 664 data in git. Every route here is invented for the
test and is not a claim about any real bus line.

The strongest check is ``test_runner_accepts_the_injected_routes``: the runner's own
``parse_base_routes`` / ``place_stops`` / ``transit_files`` run over the injected roads document
and must not raise ``TRANSIT_UNROUTABLE/BASE`` or ``STOP_UNPLACEABLE``.
"""

from __future__ import annotations

import gzip
import json
import re
from collections.abc import Iterator
from functools import lru_cache
from pathlib import Path
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import CATALOG_BASE_ROUTE_ID_PATTERN

from simtj_geoprep import catalog_injection as ci
from simtj_geoprep.artifacts import build_id_mapping, build_roads, read_net
from simtj_geoprep.boundary import BoxExtent, buffer_box
from simtj_geoprep.bus_graph import BusGraph, shortest_bus_path
from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.projection import Projection
from simtj_geoprep.settings import EPSG_32611_PROJ
from simtj_geoprep.transit_catalog.stop_catalog import (
    build_stop_catalog,
    read_stop_catalog,
)

REPO = Path(__file__).resolve().parents[5]
REFERENCE = REPO / "fixtures" / "zona-rio" / "reference"
STUDY = BoxExtent(west=-117.025, south=32.52, east=-117.01, north=32.53)
BUFFERED = buffer_box(STUDY, 300)
CATALOG = "transit-catalog-0123456789ab"
REVISION = "net-fixture-zona-rio-v1"
PROJECTION = Projection(EPSG_32611_PROJ)
BASE_ROUTE_RE = re.compile(CATALOG_BASE_ROUTE_ID_PATTERN)


@lru_cache(maxsize=1)
def _net() -> Any:
    import tempfile

    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "network.net.xml"
        path.write_bytes(gzip.decompress((REFERENCE / "network.net.xml.gz").read_bytes()))
        return read_net(path)


def _in_study(x: float, y: float) -> bool:
    lon, lat = PROJECTION.to_wgs84(x, y)
    return STUDY.west < lon < STUDY.east and STUDY.south < lat < STUDY.north


def _bus_lane(edge: Any) -> Any:
    return next(lane for lane in edge.getLanes() if lane.allows("bus"))


@lru_cache(maxsize=1)
def _path_edges() -> tuple[str, ...]:
    """A simple, bus-connected path of at least 1.2 km inside the study box (deterministic DFS)."""
    net = _net()
    graph = BusGraph.from_sumolib(net)
    inside = {
        e
        for e in graph.lengths
        if all(_in_study(x, y) for x, y, *_ in _bus_lane(net.getEdge(e)).getShape())
    }

    def extend(path: list[str], length: float) -> list[str] | None:
        if length >= 1200.0:
            return path
        for successor in graph.successors.get(path[-1], ()):
            if successor in inside and successor not in path and len(path) < 60:
                found = extend([*path, successor], length + graph.lengths[successor])
                if found is not None:
                    return found
        return None

    for start in sorted(inside):
        found = extend([start], graph.lengths[start])
        if found is not None:
            return tuple(found)
    raise LookupError("the fixture has no bus path of 1.2 km inside the study area")


def _path_coordinates(edges: tuple[str, ...]) -> list[list[float]]:
    coordinates: list[list[float]] = []
    for edge_id in edges:
        for x, y, *_ in _bus_lane(_net().getEdge(edge_id)).getShape():
            lon, lat = PROJECTION.to_wgs84(x, y)
            point = [round(lon, 7), round(lat, 7)]
            if not coordinates or coordinates[-1] != point:
                coordinates.append(point)
    return coordinates


def _feature(route_id: str, coords: list[list[float]], orientation: str = "as_drawn") -> dict:
    return {
        "type": "Feature",
        "properties": {
            "catalogRouteId": route_id,
            "name": f"Synthetic {route_id}",
            "operator": "Synthetic operator",
            "mode": "bus",
            "fareText": None,
            "scheduleText": None,
            "orientation": orientation,
        },
        "geometry": {"type": "LineString", "coordinates": coords},
    }


def _original(*features: dict) -> bytes:
    document = {
        "type": "FeatureCollection",
        "catalogVersion": CATALOG,
        "attribution": "SYNTHETIC test catalog, not Ruta 664 data",
        "license": {
            "drawnRoutes": "synthetic",
            "osmDerived": "ODbL-1.0",
            "redistribution": "NOT_CLEARED",
        },
        "retrievedAt": "2026-01-01T00:00:00.000Z",
        "features": sorted(features, key=lambda f: f["properties"]["catalogRouteId"]),
    }
    return json.dumps(document, sort_keys=True, separators=(",", ":")).encode()


def _synthetic(spacing: int = 150, orientation: str = "as_drawn", reverse_drawn: bool = False):
    line = _path_coordinates(_path_edges())
    if reverse_drawn:
        line = list(reversed(line))
    far = [[-117.0, 32.45], [-116.99, 32.45]]  # 7 km south of the study area
    original_bytes = _original(
        _feature("synth-main", line, orientation), _feature("synth-far", far)
    )
    docs = build_stop_catalog(original_bytes, spacing)
    catalog = read_stop_catalog(docs.manifest_bytes, docs.stops_bytes)
    originals = ci.parse_original_routes(json.loads(original_bytes))
    return originals, catalog


def _inject(spacing: int = 150, orientation: str = "as_drawn", reverse_drawn: bool = False, **kw):
    originals, catalog = _synthetic(spacing, orientation, reverse_drawn)
    params = ci.InjectionParams(default_headway_minutes=15, **kw)
    return catalog, ci.inject_catalog_routes(
        _net(), PROJECTION, BUFFERED, originals, catalog, params
    )


def test_routes_appear_as_base_routes_with_catalog_stops() -> None:
    catalog, result = _inject()
    assert len(result.routes) >= 1
    for route in result.routes:
        assert BASE_ROUTE_RE.match(route.route_id)
        assert route.route_id.startswith("catalog-route-synth-main")
        assert route.name is not None and route.name.startswith("Synthetic operator · ")
        assert route.headway_minutes == 15
        assert 2 <= len(route.stop_ids) <= 100 and len(set(route.stop_ids)) == len(route.stop_ids)
    assert [r.route_id for r in result.routes] == sorted(r.route_id for r in result.routes)
    assert result.headway_sources == tuple((r.route_id, "CATALOG_DEFAULT") for r in result.routes)
    assert {s.stop_catalog_version for s in result.stops} == {catalog.version}
    assert [s.stop_id for s in result.stops] == sorted(s.stop_id for s in result.stops)
    # The far route does not cross the study area: no stops, and it is not an exclusion either.
    assert not any("synth-far" in s.stop_id for s in result.stops)
    assert result.excluded == ()
    assert result.stats.routes_crossing == 1


def test_stops_snap_to_the_drawn_streets_in_the_drawn_direction() -> None:
    _catalog, result = _inject()
    path = set(_path_edges())
    assert result.stats.direction_fallbacks == 0
    assert result.stats.stops_unsnappable == 0
    assert {s.edge_id for s in result.stops} <= path


def test_a_reversed_route_is_driven_from_the_line_end() -> None:
    # Drawn against the traffic and marked reversed: the travel direction is the street direction.
    _catalog, forward = _inject(orientation="as_drawn")
    _catalog, reversed_ = _inject(orientation="reversed", reverse_drawn=True)
    assert reversed_.stats.direction_fallbacks == 0
    assert {s.edge_id for s in reversed_.stops} <= set(_path_edges())
    # Same street, same direction of travel: the first stop of the first piece is on the same edge.
    assert forward.routes and reversed_.routes
    first_forward = next(s for s in forward.stops if s.stop_id == forward.routes[0].stop_ids[0])
    first_reversed = next(
        s for s in reversed_.stops if s.stop_id == reversed_.routes[0].stop_ids[0]
    )
    assert first_forward.edge_id == first_reversed.edge_id


def test_an_unmarked_reversed_line_is_driven_the_way_it_is_drawn() -> None:
    # Drawn against the traffic and NOT marked reversed: the route follows the drawn direction,
    # so stops go on the opposite-direction twins of the path, not on the path itself.
    _catalog, result = _inject(orientation="as_drawn", reverse_drawn=True)
    assert result.routes
    assert not {s.edge_id for s in result.stops} <= set(_path_edges())


def test_too_few_stops_in_the_study_area_is_excluded_with_its_reason() -> None:
    originals, catalog = _synthetic()
    first = catalog.stops_by_route["synth-main"][0]
    tiny = BoxExtent(first.lon - 1e-5, first.lat - 1e-5, first.lon + 1e-5, first.lat + 1e-5)
    result = ci.inject_catalog_routes(
        _net(), PROJECTION, tiny, originals, catalog, ci.InjectionParams(default_headway_minutes=15)
    )
    assert result.routes == () and result.stops == ()
    assert result.excluded == (("synth-main", "CATALOG_ROUTE_TOO_FEW_STOPS"),)


def test_stops_out_of_reach_of_any_lane_are_unsnappable() -> None:
    originals, catalog = _synthetic()
    result = ci.inject_catalog_routes(
        _net(),
        PROJECTION,
        BUFFERED,
        originals,
        catalog,
        ci.InjectionParams(default_headway_minutes=15, snap_cap_meters=0.001),
    )
    assert result.routes == ()
    assert result.excluded == (("synth-main", "CATALOG_STOP_UNSNAPPABLE"),)
    assert result.stats.stops_unsnappable == result.stats.stops_in_extent > 0


def test_an_unroutable_pair_splits_the_route_and_a_route_of_only_such_pairs_is_excluded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    originals, catalog = _synthetic()
    params = ci.InjectionParams(default_headway_minutes=15)
    monkeypatch.setattr(ci, "shortest_bus_path", lambda *args: None)
    result = ci.inject_catalog_routes(_net(), PROJECTION, BUFFERED, originals, catalog, params)
    assert result.routes == ()
    assert result.excluded == (("synth-main", "CATALOG_ROUTE_UNROUTABLE"),)
    assert result.stats.pairs_unroutable == result.stats.pairs_checked > 0


def test_a_long_piece_is_cut_into_pieces_that_share_a_boundary_stop() -> None:
    _catalog, whole = _inject(spacing=100)
    longest = max(len(r.stop_ids) for r in whole.routes)
    assert longest >= 5
    _catalog, cut = _inject(spacing=100, max_stops_per_route=4)
    assert all(len(r.stop_ids) <= 4 for r in cut.routes)
    ids = [r.route_id for r in cut.routes]
    assert len(ids) > len(whole.routes) and all(re.search(r"-p[0-9]+$", i) for i in ids)
    pieces = [r.stop_ids for r in cut.routes if r.route_id.startswith(ids[0][:-3])]
    assert pieces[0][-1] == pieces[1][0]  # shared boundary stop


def test_injection_is_deterministic() -> None:
    _c, first = _inject()
    _c, second = _inject()
    assert first == second


def test_bus_graph_matches_the_runner() -> None:
    from simtj_runner.patch import transit as runner

    net = _net()
    ours, theirs = BusGraph.from_sumolib(net), runner.BusGraph.from_sumolib(net)
    assert dict(ours.lengths) == dict(theirs.lengths)
    assert dict(ours.successors) == dict(theirs.successors)
    ids = sorted(ours.lengths)[:40]
    for a in ids:
        for b in ids[::7]:
            for pos in (0.0, 50.0):
                assert shortest_bus_path(ours, a, b, 0.0, pos) == runner.shortest_bus_path(
                    theirs, a, b, 0.0, pos
                )


def _roads(result: ci.InjectionResult) -> dict[str, Any]:
    return build_roads(
        _net(),
        network_revision_id=REVISION,
        projection=PROJECTION,
        study_box=STUDY,
        stops=result.stops,
        transit_routes=result.routes,
        gap_bound_meters=60.0,
        schema_version="1.1.0",
    )


def _assert_runner_accepts(result: ci.InjectionResult) -> None:
    from simtj_runner.patch import transit as runner
    from simtj_runner.patch.applier import stop_features
    from simtj_runner.projection import SumoProjection

    roads = json.loads(json.dumps(_roads(result)))  # what the runner reads: parsed JSON
    base = runner.parse_base_routes(roads)
    assert [r.route_id for r in base] == [r.route_id for r in result.routes]
    effective = runner.effective_routes(base, [])
    stops = stop_features(roads)
    assert set(stops) == {s.stop_id for s in result.stops}
    placed = runner.place_stops(
        stops, runner.stop_ids_of(effective), _net(), SumoProjection(EPSG_32611_PROJ, (0.0, 0.0))
    )
    files = runner.transit_files(effective, placed, runner.BusGraph.from_sumolib(_net()), 3600)
    assert (files.rou_xml is not None) == bool(result.routes)
    for ours in result.stops:  # the runner's snap lands where preparation put the stop
        theirs = placed.get(ours.stop_id)
        if theirs is not None:
            assert theirs.edge_id == ours.edge_id
            assert abs((theirs.start_pos + theirs.end_pos) / 2 - ours.start_pos) < 8.0


def test_runner_accepts_the_injected_routes() -> None:
    _catalog, result = _inject(spacing=100)
    assert len(result.routes) >= 1
    _assert_runner_accepts(result)


@given(
    spacing=st.integers(min_value=100, max_value=400),
    reverse=st.booleans(),
    cap=st.sampled_from([5, 15, 40]),
)
def test_property_every_injected_route_is_routable_by_the_runner(
    spacing: int, reverse: bool, cap: int
) -> None:
    """Property: FOR ALL spacing, orientation and snap cap, what injection emits is accepted by
    the runner (no TRANSIT_UNROUTABLE/BASE, no STOP_UNPLACEABLE), ids are unique and sorted, and
    each route has 2 to MAX_STOPS_PER_ROUTE stops."""
    _catalog, result = _inject(
        spacing=spacing,
        orientation="reversed" if reverse else "as_drawn",
        reverse_drawn=reverse,
        snap_cap_meters=float(cap),
    )
    _assert_runner_accepts(result)
    assert [r.route_id for r in result.routes] == sorted({r.route_id for r in result.routes})
    for route in result.routes:
        assert 2 <= len(route.stop_ids) <= 100
        assert len(set(route.stop_ids)) == len(route.stop_ids)
        assert BASE_ROUTE_RE.match(route.route_id)


def test_id_mapping_records_the_catalog_origin_of_every_catalog_stop() -> None:
    _catalog, result = _inject()
    mapping = build_id_mapping(_net(), REVISION, result.stops, schema_version="1.1.0")
    assert mapping["schemaVersion"] == "1.1.0"
    for entry in mapping["transitStops"]:
        assert entry["osmRefs"] == []
        assert entry["catalogRef"]["stopId"] == entry["stopId"]
        assert entry["catalogRef"]["stopCatalogVersion"].startswith("transit-stops-")
    # A 1.0.x reader rejects ``catalogRef``, so catalog stops are never written at 1.0.0.
    with pytest.raises(PrepFailure, match="schema 1.1.0"):
        build_id_mapping(_net(), REVISION, result.stops)


def test_without_catalog_stops_the_documents_are_the_1_0_0_ones() -> None:
    plain = build_id_mapping(_net(), REVISION, ())
    assert plain["schemaVersion"] == "1.0.0" and plain["transitStops"] == []
    roads = build_roads(
        _net(), network_revision_id=REVISION, projection=PROJECTION, study_box=STUDY
    )
    assert roads["schemaVersion"] == "1.0.0" and roads["transitRoutes"] == []


def test_route_names_and_ids_obey_their_bounds() -> None:
    assert ci.route_display_name("Op", "Ruta 1", None) == "Op · Ruta 1"
    assert ci.route_display_name(None, "Ruta 1", None) == "Ruta 1"
    assert ci.route_display_name(None, None, None) is None
    assert ci.route_display_name("O" * 200, "n", None) == "O" * 120
    named = ci.route_display_name("O" * 200, "n", 3)
    assert named is not None and len(named) == 120 and named.endswith(" · tramo 3")
    assert ci.piece_route_id("abc", None) == "catalog-route-abc"
    assert ci.piece_route_id("abc", 2) == "catalog-route-abc-p2"
    longest = ci.piece_route_id("a" * 64, 12)
    assert len(longest) == len("catalog-route-") + 64 and BASE_ROUTE_RE.match(longest)


@pytest.fixture(scope="module", autouse=True)
def _reset_cache() -> Iterator[None]:
    yield
    _net.cache_clear()
