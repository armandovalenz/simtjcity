import pytest
from hypothesis import given
from hypothesis import strategies as st
from pydantic import ValidationError
from simtj_contracts import IdMapping, NetworkIdIndex

from simtj_geoprep.roads_model import BaseTransitRoute, RoadsFeatureCollection
from simtj_geoprep.transit import (
    MAX_STOPS_PER_ROUTE,
    OsmRouteRelation,
    derive_transit_routes,
    parse_interval_minutes,
    transit_route_id_for,
)


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("10", 10),
        ("00:15", 15),
        ("00:07:40", 8),
        ("01:00", 60),
        ("7.5", 8),
        ("0", None),
        ("121", None),
        ("02:01", None),
        ("abc", None),
        ("", None),
        ("-5", None),
        (None, None),
    ],
)
def test_parse_interval_minutes(value: str | None, expected: int | None) -> None:
    assert parse_interval_minutes(value) == expected


def test_route_id() -> None:
    assert transit_route_id_for(42) == "osm-route-42"


def _index(stops: list[str]) -> NetworkIdIndex:
    return NetworkIdIndex.model_validate(
        {
            "schemaVersion": "1.0.0",
            "networkRevisionId": "net-01",
            "edgeIds": [],
            "junctionIds": [],
            "signalizedJunctionIds": [],
            "transitStopIds": stops,
            "transitRouteIds": [],
        }
    )


def _id_mapping(stops: list[tuple[str, list[tuple[str, int]]]]) -> IdMapping:
    """A contract ``IdMapping`` carrying only transit stops (edges and junctions empty)."""
    return IdMapping.model_validate(
        {
            "schemaVersion": "1.0.0",
            "networkRevisionId": "net-test",
            "edges": [],
            "junctions": [],
            "transitStops": [
                {"stopId": sid, "osmRefs": [{"type": t, "id": i} for t, i in refs]}
                for sid, refs in stops
            ],
        }
    )


MAPPING = _id_mapping([(f"s{n}", [("node", n)]) for n in (1, 2, 3)] + [("s4", [("way", 4)])])


def test_derives_route_with_repeats_dropped_and_roles() -> None:
    rel = OsmRouteRelation(
        7,
        {"name": "Ruta 7", "interval": "00:20"},
        (
            ("n", 1, "stop"),
            ("n", 99, "stop"),  # unmapped
            ("w", 5, ""),  # not a stop role
            ("n", 2, "platform_entry_only"),
            ("n", 1, "stop_exit_only"),  # repeat
            ("w", 4, "stop_entry_only"),
        ),
    )
    out = derive_transit_routes([rel], _index(["s1", "s2", "s3", "s4"]), MAPPING, 15)
    (route,) = out.routes
    assert route.route_id == "osm-route-7"
    assert route.name == "Ruta 7"
    assert route.stop_ids == ("s1", "s2", "s4")
    assert route.headway_minutes == 20
    assert out.headway_sources == (("osm-route-7", "OSM_INTERVAL"),)
    assert out.excluded == ()


def test_default_headway_and_sorted_output() -> None:
    members = (("n", 1, "stop"), ("n", 2, "stop"))
    rels = [
        OsmRouteRelation(20, {"interval": "bad"}, members),
        OsmRouteRelation(10, {}, members),
    ]
    out = derive_transit_routes(rels, _index(["s1", "s2"]), MAPPING, 15)
    assert [r.route_id for r in out.routes] == ["osm-route-10", "osm-route-20"]
    assert all(r.headway_minutes == 15 and r.name is None for r in out.routes)
    assert out.headway_sources == (("osm-route-10", "DEFAULT"), ("osm-route-20", "DEFAULT"))


def test_one_mapped_stop_is_excluded() -> None:
    rel = OsmRouteRelation(3, {}, (("n", 1, "stop"), ("n", 99, "stop")))
    out = derive_transit_routes([rel], _index(["s1"]), MAPPING, 15)
    assert out.routes == ()
    assert out.excluded == ((3, "TOO_FEW_MAPPED_STOPS"),)


def test_stop_not_in_index_is_unmapped() -> None:
    rel = OsmRouteRelation(3, {}, (("n", 1, "stop"), ("n", 2, "stop")))
    out = derive_transit_routes([rel], _index(["s1"]), MAPPING, 15)
    assert out.excluded == ((3, "TOO_FEW_MAPPED_STOPS"),)


def test_too_many_mapped_stops() -> None:
    n = 101
    mapping = _id_mapping([(f"s{i}", [("node", i)]) for i in range(n)])
    rel = OsmRouteRelation(9, {}, tuple(("n", i, "stop") for i in range(n)))
    out = derive_transit_routes([rel], _index([f"s{i}" for i in range(n)]), mapping, 15)
    assert out.excluded == ((9, "TOO_MANY_MAPPED_STOPS"),)


def test_derived_routes_validate_in_roads_model() -> None:
    rel = OsmRouteRelation(7, {"name": "R"}, (("n", 1, "stop"), ("n", 2, "stop")))
    out = derive_transit_routes([rel], _index(["s1", "s2"]), MAPPING, 15)
    r = out.routes[0]
    BaseTransitRoute.model_validate(
        {
            "routeId": r.route_id,
            "name": r.name,
            "stopIds": list(r.stop_ids),
            "headwayMinutes": r.headway_minutes,
        }
    )


def _collection(**over: object) -> dict[str, object]:
    base: dict[str, object] = {
        "type": "FeatureCollection",
        "schemaVersion": "1.0.0",
        "networkRevisionId": "net-01",
        "transitRoutes": [],
        "features": [
            {
                "type": "Feature",
                "id": "e1",
                "geometry": {"type": "LineString", "coordinates": [[-117.0, 32.5], [-117.1, 32.5]]},
                "properties": {
                    "kind": "edge",
                    "fromJunctionId": "j1",
                    "toJunctionId": "j2",
                    "laneCount": 1,
                    "allowsVehicles": True,
                    "allowsBus": False,
                    "inStudyArea": True,
                    "speedMps": 13.9,
                },
            },
            {
                "type": "Feature",
                "id": "s1",
                "geometry": {"type": "Point", "coordinates": [-117.0, 32.5]},
                "properties": {"kind": "stop", "edgeId": "e1"},
            },
        ],
    }
    base.update(over)
    return base


def test_roads_collection_valid_and_camel_case_round_trip() -> None:
    model = RoadsFeatureCollection.model_validate(_collection())
    assert RoadsFeatureCollection.model_validate(model.model_dump(by_alias=True)) == model


@pytest.mark.parametrize(
    "bad",
    [
        {"extra": 1},
        {"transitRoutes": [{"routeId": "bus-1", "stopIds": ["a", "b"], "headwayMinutes": 5}]},
        {"transitRoutes": [{"routeId": "osm-route-1", "stopIds": ["a", "a"], "headwayMinutes": 5}]},
        {"transitRoutes": [{"routeId": "osm-route-1", "stopIds": ["a", "b"], "headwayMinutes": 0}]},
        {"networkRevisionId": "bad"},
    ],
)
def test_roads_collection_rejects_invalid(bad: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        RoadsFeatureCollection.model_validate(_collection(**bad))


def test_roads_collection_rejects_swapped_coordinates() -> None:
    data = _collection()
    data["features"][1]["geometry"]["coordinates"] = [32.5, -117.0]  # type: ignore[index]
    with pytest.raises(ValidationError):
        RoadsFeatureCollection.model_validate(data)


# ---------------------------------------------------------------------------
# Property 31 (design.md): derived base transit routes match a reference model.
# The reference model is built from the generator's own structured choices (it never
# calls the code under test), so interval expectations come from the generated numbers.
# ---------------------------------------------------------------------------

_STOP_ROLES = ["stop", "stop_entry_only", "stop_exit_only", "platform", "platform_entry_only"]
_OTHER_ROLES = ["", "route", "forward", "via"]
_MALFORMED = ["abc", "", "1:2:3:4", "-5", "10 min", "1,5", ":30", "00:", "1e2"]


@st.composite
def _interval(draw: st.DrawFn) -> tuple[str | None, int | None]:
    """An optional ``interval`` tag and the headway the reference model expects (or None)."""
    kind = draw(st.sampled_from(["absent", "minutes", "range", "hhmm", "hhmmss", "decimal", "bad"]))
    if kind == "absent":
        return None, None
    if kind == "minutes":
        m = draw(st.integers(1, 120))
        return str(m), m
    if kind == "range":
        m = draw(st.sampled_from([0, 121, 122, 500, 10_000]))
        return str(m), None
    if kind == "decimal":
        whole = draw(st.integers(0, 130))
        text = f"{whole}.5"  # exactly representable; half rounds up
        return text, (whole + 1 if 1 <= whole + 1 <= 120 else None)
    if kind == "hhmm":
        h, mm = draw(st.integers(0, 3)), draw(st.integers(0, 59))
        total = h * 60 + mm
        return f"{h:02d}:{mm:02d}", (total if 1 <= total <= 120 else None)
    if kind == "hhmmss":
        h, mm, ss = draw(st.integers(0, 3)), draw(st.integers(0, 59)), draw(st.integers(0, 59))
        rounded = (h * 3600 + mm * 60 + ss + 30) // 60  # round half up, integer arithmetic
        return f"{h:02d}:{mm:02d}:{ss:02d}", (rounded if 1 <= rounded <= 120 else None)
    return draw(st.sampled_from(_MALFORMED)), None


@st.composite
def _scenario(draw: st.DrawFn):  # noqa: ANN202
    n_stops = draw(st.one_of(st.integers(0, 8), st.sampled_from([100, 101, 102])))
    stop_ids = [f"stop-{i:03d}" for i in range(n_stops)]
    # Each stop owns distinct OSM refs (node and/or way), so the ref -> stop map is unambiguous.
    refs: dict[str, list[tuple[str, int]]] = {}
    for i, sid in enumerate(stop_ids):
        kinds = draw(st.sampled_from([("n",), ("w",), ("n", "w")]))
        refs[sid] = [(k, 1000 + i) for k in kinds]
    removed = (
        draw(st.sets(st.sampled_from(stop_ids), max_size=3)) if stop_ids else set[str]()
    )  # in id_mapping but not in the index -> unmapped
    in_index = [s for s in stop_ids if s not in removed]
    ref_to_stop = {r: s for s in in_index for r in refs[s]}
    all_refs = [r for s in stop_ids for r in refs[s]]
    unmapped = [("n", 9000), ("w", 9001), ("n", 9002)]
    pool = st.sampled_from(all_refs + unmapped)
    member_roles = st.sampled_from(_STOP_ROLES + _OTHER_ROLES)

    relation_ids = draw(st.lists(st.integers(1, 10**9), unique=True, max_size=6))
    relations: list[OsmRouteRelation] = []
    expected_interval: dict[int, int | None] = {}
    for rid in relation_ids:
        if all_refs and draw(st.integers(0, 5)) == 0:
            # Long relation walking every stop, to reach the MAX_STOPS_PER_ROUTE boundary.
            members = tuple((t, r, "stop") for t, r in all_refs)
        else:
            raw = draw(st.lists(st.tuples(pool, member_roles), max_size=14))
            members = tuple((ref[0], ref[1], role) for ref, role in raw)
        tags: dict[str, str] = {"type": "route", "route": "bus"}
        if draw(st.booleans()):
            tags["name"] = draw(st.text(min_size=1, max_size=30))
        text, expected = draw(_interval())
        if text is not None:
            tags["interval"] = text
        expected_interval[rid] = expected
        relations.append(OsmRouteRelation(rid, tags, members))  # type: ignore[arg-type]

    mapping = _id_mapping(
        [(s, [("node" if t == "n" else "way", n) for t, n in refs[s]]) for s in stop_ids]
    )
    default_headway = draw(st.integers(1, 120))
    return relations, expected_interval, in_index, ref_to_stop, mapping, default_headway


@given(_scenario())
def test_property_31_derived_transit_routes_match_reference_model(scenario) -> None:  # noqa: ANN001
    """Property 31. Validates: Requirements 10.9, 10.10, 10.11, 10.12."""
    relations, expected_interval, in_index, ref_to_stop, mapping, default_headway = scenario
    index = NetworkIdIndex.model_validate(
        {
            "schemaVersion": "1.0.0",
            "networkRevisionId": "net-01",
            "edgeIds": [],
            "junctionIds": [],
            "signalizedJunctionIds": [],
            "transitStopIds": in_index,
            "transitRouteIds": sorted(transit_route_id_for(r.relation_id) for r in relations),
        }
    )
    out = derive_transit_routes(relations, index, mapping, default_headway)

    # Reference model.
    expected_routes: dict[str, tuple[str | None, tuple[str, ...], int, str]] = {}
    expected_excluded: list[tuple[int, str]] = []
    for rel in relations:
        stops: list[str] = []
        for t, ref, role in rel.members:
            if role not in _STOP_ROLES:
                continue
            sid = ref_to_stop.get((t, ref))
            if sid is not None and sid not in stops:
                stops.append(sid)
        if len(stops) < 2:
            expected_excluded.append((rel.relation_id, "TOO_FEW_MAPPED_STOPS"))
        elif len(stops) > MAX_STOPS_PER_ROUTE:
            expected_excluded.append((rel.relation_id, "TOO_MANY_MAPPED_STOPS"))
        else:
            parsed = expected_interval[rel.relation_id]
            expected_routes[transit_route_id_for(rel.relation_id)] = (
                rel.tags.get("name"),
                tuple(stops),
                parsed if parsed is not None else default_headway,
                "OSM_INTERVAL" if parsed is not None else "DEFAULT",
            )

    route_ids = [r.route_id for r in out.routes]
    assert len(set(route_ids)) == len(route_ids)
    assert set(route_ids) <= set(index.transit_route_ids)
    assert set(route_ids) == set(expected_routes)
    assert sorted(out.excluded) == sorted(expected_excluded)
    assert dict(out.headway_sources) == {k: v[3] for k, v in expected_routes.items()}
    assert len(out.headway_sources) == len(out.routes)
    for route in out.routes:
        name, stop_ids, headway, _ = expected_routes[route.route_id]
        assert route.name == name
        assert route.stop_ids == stop_ids
        assert route.headway_minutes == headway
        assert len(route.stop_ids) >= 2
        assert len(set(route.stop_ids)) == len(route.stop_ids)
        assert set(route.stop_ids) <= set(index.transit_stop_ids)
        BaseTransitRoute.model_validate(
            {
                "routeId": route.route_id,
                "name": route.name,
                "stopIds": list(route.stop_ids),
                "headwayMinutes": route.headway_minutes,
            }
        )
