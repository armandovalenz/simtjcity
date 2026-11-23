"""Stops mode: terminal BASE stops plus seeded SYNTHETIC_ON_DEMAND candidates (synthetic grid).

Nothing here is real data. The grid net has no ``<location>``, so terminal centroids are encoded as
pseudo lon/lat with ``to_xy`` as their exact inverse (a labeled test shim, not a projection).

Properties (testing.md; each has exactly one test below):

* Property S1 - same inputs and seed give byte-identical files.
* Property S2 - a different ``runSeed`` never changes the BASE stop set.
* Property S3 - every vehicle visits every BASE stop of its piece, in route order.
* Property S4 - every stop lies on an edge of the vehicle's route, on a lane allowing its vClass,
  and the stop sequence follows the route edge order.
* Property S5 - candidate spacing: ``min_spacing_m`` apart, ``base_exclusion_m`` from base stops,
  ``junction_margin_m`` from both edge ends.
"""

from __future__ import annotations

import json
from pathlib import Path
from xml.etree import ElementTree

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from simtj_geoprep.transit_catalog.catalog import Catalog
from simtj_geoprep.transit_catalog.emit import MODE_VCLASS, ApplyParams, apply_catalog
from simtj_geoprep.transit_catalog.fakes import SIZE, SPACING, build_grid, route_over
from simtj_geoprep.transit_catalog.stops import (
    LABEL_BASE,
    LABEL_CANDIDATE,
    StopParams,
    draw_int,
    unit,
)

GRID = build_grid()


def lonlat(x: float, y: float) -> list[float]:
    return [-117.0 + x / 1e5, 32.5 + y / 1e5]


def to_xy(lon: float, lat: float) -> tuple[float, float]:  # inverse of ``lonlat`` (test shim)
    return (lon + 117.0) * 1e5, (lat - 32.5) * 1e5


def terminal(tid: str, x: float, y: float) -> dict:
    return {
        "centroid": lonlat(x, y),
        "kind": "BASE",
        "name": f"Sitio {tid}",
        "terminalId": tid,
    }


def assoc(tid: str, way_id: int = 999_999, direction: str = "forward") -> dict:
    """``way_id`` 999999 is in no network: placement falls back to the nearest piece lane."""
    return {"crossOperator": False, "direction": direction, "terminalId": tid, "wayId": way_id}


def make_catalog(routes, terminals, associations) -> Catalog:
    doc = {
        "routes": [
            {"catalogRouteId": r.route_id, "terminals": associations.get(r.route_id, [])}
            for r in routes
        ],
        "terminals": terminals,
    }
    return Catalog(
        "transit-catalog-test", Path("."), {"contentSha256": "sha256:x"}, tuple(routes), doc
    )


@pytest.fixture(scope="module")
def net_files(tmp_path_factory):
    d = tmp_path_factory.mktemp("grid")
    net_path, map_path, manifest = GRID.write(d)
    return net_path, map_path, manifest, GRID.read_net(d / "sumo")


def run_apply(net_files, catalog, stops: StopParams, end_seconds: int = 3600):
    net_path, map_path, manifest, net = net_files
    return apply_catalog(
        catalog,
        net_path,
        map_path,
        manifest,
        ApplyParams(end_seconds=end_seconds, stops=stops),
        net=net,
        to_xy=to_xy,
    )


def parse(out):
    add = ElementTree.fromstring(out.add_xml)
    rou = ElementTree.fromstring(out.rou_xml)
    stops = {}
    for b in add.iter("busStop"):
        label = next(p.attrib["value"] for p in b.iter("param") if p.attrib["key"] == "label")
        stops[b.attrib["id"]] = {**b.attrib, "label": label}
    routes = {r.attrib["id"]: r.attrib["edges"].split() for r in rou.iter("route")}
    vehicles = [
        (v.attrib, [(s.attrib["busStop"], int(s.attrib["duration"])) for s in v.iter("stop")])
        for v in rou.iter("vehicle")
    ]
    return stops, routes, vehicles, json.loads(out.manifest_bytes)


# Route bus-a: nodes 0-1-2-3 along y=0 then 3-7-11 up x=600 (ways 1000 split, 1002, 1004, ...).
BUS_ROUTE = route_over("bus-a", [0, 1, 2, 3, 7, 11], "bus")
TAXI_ROUTE = route_over("taxi-b", [12, 13, 14, 15, 11], "share_taxi")
TERMINALS = [
    terminal("t-near", 300.0, 12.0),  # beside way 1002 (200..400, y=0)
    terminal("t-up", 612.0, 300.0),  # beside the x=600 leg
    terminal("t-far", 300.0, 500.0),  # 300 m from bus-a: beyond max_snap_m (150)
]


def example_catalog() -> Catalog:
    return make_catalog(
        (BUS_ROUTE, TAXI_ROUTE),
        TERMINALS,
        {
            "bus-a": [assoc("t-near", 1002), assoc("t-up"), assoc("t-far")],
            "taxi-b": [assoc("t-up")],
        },
    )


# --- example tests --------------------------------------------------------------------------


def test_happy_path_places_base_and_labeled_candidates(net_files) -> None:
    out = run_apply(net_files, example_catalog(), StopParams())
    stops, routes, vehicles, manifest = parse(out)
    base = {k: v for k, v in stops.items() if v["label"] == LABEL_BASE}
    cands = {k: v for k, v in stops.items() if v["label"] == LABEL_CANDIDATE}
    assert {v["name"] for v in base.values()} == {"Sitio t-near", "Sitio t-up"}
    assert cands and all(v["name"] == LABEL_CANDIDATE for v in cands.values())
    near = next(v for v in base.values() if v["name"] == "Sitio t-near")
    assert near["lane"] == "1002_0" and float(near["startPos"]) == 85.0  # 100 m - 30 m / 2
    bus_piece = next(r for r in manifest["routes"] if r["catalogRouteId"] == "bus-a")["pieces"][0]
    by_tid = {b["terminalId"]: b for b in bus_piece["stops"]["baseStops"]}
    assert by_tid["t-near"]["snapMethod"] == "ASSOCIATED_WAY"
    assert by_tid["t-up"]["snapMethod"] == "NEAREST_PIECE_LANE"
    skipped = bus_piece["stops"]["skippedTerminals"]
    assert [(s["terminalId"], s["reason"]) for s in skipped] == [("t-far", "TERMINAL_NOT_ON_PIECE")]
    s = manifest["stops"]
    assert s["emitted"] and s["dwellLabel"] == "SYNTHETIC" and s["runSeed"] == 42
    assert s["mode"] == "BASE_TERMINALS_PLUS_SYNTHETIC_ON_DEMAND"
    assert manifest["totals"]["flows"] == 0 and manifest["totals"]["vehicles"] == len(vehicles)
    # 3600 s: bus headway 15 min -> 4 vehicles, share taxi 10 min -> 6 vehicles
    assert len(vehicles) == 10
    lo, hi = StopParams().base_dwell_s
    for attrib, seq in vehicles:
        names = {stops[i]["name"] for i, _ in seq if stops[i]["label"] == LABEL_BASE}
        assert names == (
            {"Sitio t-near", "Sitio t-up"} if attrib["line"] == "bus-a" else {"Sitio t-up"}
        )
        assert all(lo <= d <= hi for i, d in seq if stops[i]["label"] == LABEL_BASE)
    assert "SYNTHETIC" in out.add_xml.decode()


def test_share_taxi_stops_use_taxi_lanes_and_vtype(net_files) -> None:
    out = run_apply(net_files, example_catalog(), StopParams())
    stops, routes, vehicles, _ = parse(out)
    taxis = [v for v in vehicles if v[0]["line"] == "taxi-b"]
    assert taxis and all(v[0]["type"] == "simtj_share_taxi" for v in taxis)
    net = net_files[3]
    for _attrib, seq in taxis:
        for sid, _ in seq:
            lane = net.getLane(stops[sid]["lane"])
            assert lane.allows(MODE_VCLASS["share_taxi"])


def test_seed_changes_candidates_and_visits_but_not_base(net_files) -> None:
    a = parse(run_apply(net_files, example_catalog(), StopParams(run_seed=42)))
    b = parse(run_apply(net_files, example_catalog(), StopParams(run_seed=7)))
    base = lambda s: {k: v for k, v in s.items() if v["label"] == LABEL_BASE}  # noqa: E731
    assert base(a[0]) == base(b[0])
    assert a[2] != b[2]  # candidate visits or dwell differ


def test_stopless_mode_is_still_available(net_files) -> None:
    net_path, map_path, manifest, net = net_files
    out = apply_catalog(
        example_catalog(), net_path, map_path, manifest, ApplyParams(stops=None), net=net
    )
    rou = ElementTree.fromstring(out.rou_xml)
    assert list(rou.iter("flow")) and not list(rou.iter("vehicle")) and not list(rou.iter("stop"))
    assert json.loads(out.manifest_bytes)["stops"]["emitted"] is False


def test_catalog_without_terminals_gives_only_candidates(net_files) -> None:
    catalog = Catalog(
        "transit-catalog-test", Path("."), {"contentSha256": "sha256:x"}, (BUS_ROUTE,), None
    )
    stops, *_rest, manifest = parse(run_apply(net_files, catalog, StopParams()))
    assert stops and {v["label"] for v in stops.values()} == {LABEL_CANDIDATE}
    assert manifest["stops"]["terminalsInCatalog"] is False


@pytest.mark.parametrize(
    "bad",
    [
        StopParams(run_seed="42"),  # type: ignore[arg-type]
        StopParams(base_dwell_s=(120, 60)),
        StopParams(candidate_dwell_s=(0, 10)),
        StopParams(visit_probability={"bus": 1.5, "share_taxi": 0.5}),
        StopParams(mean_spacing_m={"bus": 50.0, "share_taxi": 250.0}),
        StopParams(base_exclusion_m=5.0),
        StopParams(candidate_stop_length_m=1.0),
    ],
)
def test_invalid_stop_parameters_are_rejected(bad: StopParams) -> None:
    with pytest.raises(ValueError):
        ApplyParams(stops=bad).validate()


def test_unit_and_draw_int_are_stable_and_bounded() -> None:
    # pinned value: a change of the seed derivation is a breaking change of every output
    assert unit("a", 1) == unit("a", 1) != unit("a", 2)
    assert round(unit("x"), 12) == round(int("2d711642b726b044", 16) / 2**64, 12)
    assert {draw_int(u / 10, 10, 12) for u in range(10)} == {10, 11, 12}


# --- properties -----------------------------------------------------------------------------

NEIGHBOURS = {
    n: [
        m
        for m in (n - 1, n + 1, n - SIZE, n + SIZE)
        if 0 <= m < SIZE * SIZE and (abs(m - n) == SIZE or m // SIZE == n // SIZE)
    ]
    for n in range(SIZE * SIZE)
}


@st.composite
def walks(draw):
    """A simple path on the grid (no node twice), at least 3 links long."""
    start = draw(st.integers(0, SIZE * SIZE - 1))
    path = [start]
    for _ in range(draw(st.integers(3, 8))):
        options = [m for m in NEIGHBOURS[path[-1]] if m not in path]
        if not options:
            break
        path.append(draw(st.sampled_from(options)))
    return path


@st.composite
def scenarios(draw):
    n_routes = draw(st.integers(1, 3))
    routes, nodes = [], []
    for i in range(n_routes):
        mode = draw(st.sampled_from(["bus", "share_taxi"]))
        walk = draw(walks())
        nodes.extend(walk)
        routes.append(route_over(f"r{i}", walk, mode))
    terms = []
    for j in range(draw(st.integers(0, 5))):
        # near a route node, so most terminals land on a piece (non-vacuous S2, S3)
        node = draw(st.sampled_from(nodes))
        x0, y0 = (node % SIZE) * SPACING, (node // SIZE) * SPACING
        dx = draw(st.floats(-120, 120, allow_nan=False))
        dy = draw(st.floats(-120, 120, allow_nan=False))
        terms.append(terminal(f"t{j}", x0 + dx, y0 + dy))
    associations = {
        r.route_id: [assoc(t["terminalId"]) for t in terms if draw(st.booleans())] for r in routes
    }
    params = StopParams(
        run_seed=draw(st.integers(0, 2**31)),
        mean_spacing_m={
            "bus": draw(st.floats(150, 500)),
            "share_taxi": draw(st.floats(150, 500)),
        },
        visit_probability={"bus": draw(st.floats(0, 1)), "share_taxi": draw(st.floats(0, 1))},
        min_spacing_m=draw(st.floats(40, 140)),
        junction_margin_m=draw(st.floats(0, 30)),
        base_exclusion_m=draw(st.floats(25, 80)),
    )
    return make_catalog(routes, terms, associations), params


PROPERTY = settings(
    max_examples=100, deadline=None, suppress_health_check=[HealthCheck.function_scoped_fixture]
)


@PROPERTY
@given(scenarios())
def test_property_s1_same_inputs_and_seed_are_byte_identical(net_files, scenario) -> None:
    """Property S1. Validates: determinism (tech.md reproducibility)."""
    catalog, params = scenario
    a = run_apply(net_files, catalog, params, 1800)
    b = run_apply(net_files, catalog, params, 1800)
    assert (a.add_xml, a.rou_xml, a.manifest_bytes) == (b.add_xml, b.rou_xml, b.manifest_bytes)


@PROPERTY
@given(scenarios(), st.integers(0, 2**31))
def test_property_s2_other_seed_never_moves_base_stops(net_files, scenario, other) -> None:
    """Property S2. Validates: base stops are seed independent."""
    catalog, params = scenario
    a = parse(run_apply(net_files, catalog, params, 1800))[0]
    b = parse(
        run_apply(net_files, catalog, StopParams(**{**params.__dict__, "run_seed": other}), 1800)
    )[0]
    base = lambda s: {k: v for k, v in s.items() if v["label"] == LABEL_BASE}  # noqa: E731
    assert base(a) == base(b)


@PROPERTY
@given(scenarios())
def test_property_s3_every_vehicle_visits_all_base_stops_in_order(net_files, scenario) -> None:
    """Property S3. Validates: always stop at the map stations."""
    catalog, params = scenario
    stops, routes, vehicles, manifest = parse(run_apply(net_files, catalog, params, 1800))
    base_by_flow = {
        p["flowId"]: [b["stopId"] for b in p["stops"]["baseStops"]]
        for r in manifest["routes"]
        for p in r["pieces"]
        if p["status"] == "KEPT"
    }
    for attrib, seq in vehicles:
        visited = [sid for sid, _ in seq if stops[sid]["label"] == LABEL_BASE]
        assert visited == base_by_flow[attrib["route"]]  # same set, same (route) order


@PROPERTY
@given(scenarios())
def test_property_s4_stops_on_route_edges_with_permitted_lanes(net_files, scenario) -> None:
    """Property S4. Validates: stop order matches route edge order; lane allows the vClass."""
    catalog, params = scenario
    net = net_files[3]
    stops, routes, vehicles, _ = parse(run_apply(net_files, catalog, params, 1800))
    vclass = {"simtj_bus": "bus", "simtj_share_taxi": "taxi"}
    for attrib, seq in vehicles:
        edges = routes[attrib["route"]]
        cursor = (-1, -1.0)
        for sid, duration in seq:
            s = stops[sid]
            lane = net.getLane(s["lane"])
            assert lane.allows(vclass[attrib["type"]])
            edge = lane.getEdge().getID()
            assert edge in edges and edges.count(edge) == 1
            here = (edges.index(edge), float(s["startPos"]))
            assert here > cursor
            assert 0 <= float(s["startPos"]) < float(s["endPos"]) <= lane.getLength() + 1e-6
            cursor = (here[0], float(s["endPos"]) - 1e-9)
            assert duration >= 1


@PROPERTY
@given(scenarios())
def test_property_s5_candidate_spacing_constraints_hold(net_files, scenario) -> None:
    """Property S5. Validates: spacing, junction margin and distance from base stops."""
    catalog, params = scenario
    net = net_files[3]
    *_x, manifest = parse(run_apply(net_files, catalog, params, 1800))
    for r in manifest["routes"]:
        for p in r["pieces"]:
            if p["status"] != "KEPT":
                continue
            cands = p["stops"]["candidateStops"]
            bases = p["stops"]["baseStops"]
            chain = [c["chainageM"] for c in cands]
            assert chain == sorted(chain)
            assert all(
                b - a >= params.min_spacing_m - 1e-6 for a, b in zip(chain, chain[1:], strict=False)
            )
            for c in cands:
                assert all(
                    abs(c["chainageM"] - b["chainageM"]) >= params.base_exclusion_m - 1e-6
                    for b in bases
                )
                length = net.getLane(c["laneId"]).getLength()
                assert c["startPos"] >= params.junction_margin_m - 0.01
                assert c["endPos"] <= length - params.junction_margin_m + 0.01
                assert c["label"] == LABEL_CANDIDATE
