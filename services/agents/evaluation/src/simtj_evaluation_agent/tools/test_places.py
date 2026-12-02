"""Place names for recommendation targets (spin-agent-delegation 3a.1, requirements 23 to 25).

The roads are a SYNTHETIC document (``testing/roads_fixture.py``): invented street names, not
Tijuana data. The naming rules must equal the Helper_API lookup, so each rule has a case.
"""

from typing import Any

from simtj_evaluation_agent.testing.roads_fixture import HOSTILE, PASEO, SANCHEZ, synthetic_roads
from simtj_evaluation_agent.tools.places import (
    INTERSECTION_NAME_SEPARATOR,
    RoadsIndex,
    is_safe_name,
    resolve_places,
    same_place,
)

REVISION = "net-zonario01"


def _index() -> RoadsIndex:
    return RoadsIndex(synthetic_roads(REVISION))


def _op(kind: str, **target: str) -> dict[str, Any]:
    return {"opId": "op-x", "type": kind, **target}


def test_a_unique_street_name_is_the_display_name_and_has_no_cross_streets() -> None:
    [place] = resolve_places(_index(), [_op("REVERSE_DIRECTION", edgeId="e-paseo-1")])
    assert place == {
        "kind": "ROAD_SEGMENT",
        "id": "e-paseo-1",
        "networkRevisionId": REVISION,
        "displayName": PASEO,
    }


def test_a_shared_street_name_gets_the_streets_at_its_ends() -> None:
    [place] = resolve_places(_index(), [_op("SET_EDGE_DIRECTION", edgeId="e-sanchez-2")])
    assert place["displayName"] == SANCHEZ and place["crossStreets"] == [PASEO]


def test_an_intersection_is_its_distinct_street_names_sorted() -> None:
    [place] = resolve_places(_index(), [_op("ADD_TRAFFIC_SIGNAL", junctionId="j-cruce-9")])
    expected = INTERSECTION_NAME_SEPARATOR.join(sorted({PASEO, SANCHEZ}))
    assert place["kind"] == "INTERSECTION" and place["displayName"] == expected


def test_a_signal_is_named_as_its_intersection_when_the_junction_is_signalized() -> None:
    [place] = resolve_places(_index(), [_op("SET_SIGNAL_PHASE", junctionId="j-cruce-9")])
    assert place["kind"] == "TRAFFIC_SIGNAL"
    assert place["displayName"] == INTERSECTION_NAME_SEPARATOR.join(sorted({PASEO, SANCHEZ}))
    # A junction without a signal is no traffic signal: nothing is offered.
    assert resolve_places(_index(), [_op("REMOVE_TRAFFIC_SIGNAL", junctionId="j-b")]) == []


def test_an_unnamed_road_segment_has_no_display_name() -> None:
    [place] = resolve_places(_index(), [_op("REVERSE_DIRECTION", edgeId="e-unnamed-4")])
    assert place == {"kind": "ROAD_SEGMENT", "id": "e-unnamed-4", "networkRevisionId": REVISION}


def test_a_hostile_name_is_never_offered() -> None:
    assert not is_safe_name(HOSTILE)
    assert resolve_places(_index(), [_op("REVERSE_DIRECTION", edgeId="e-hostil-5")]) == []


def test_an_id_that_is_not_in_the_revision_and_a_route_resolve_to_nothing() -> None:
    operations = [
        _op("REVERSE_DIRECTION", edgeId="e-made-up"),
        _op("REMOVE_TRANSIT_ROUTE", routeId="r-ruta"),
        _op("UPSERT_TRANSIT_ROUTE", routeId="r-ruta"),
    ]
    assert resolve_places(_index(), operations) == []


def test_places_are_deduplicated_and_capped_in_operation_order() -> None:
    ops = [_op("REVERSE_DIRECTION", edgeId="e-paseo-1")] * 3
    ops += [
        _op("SET_EDGE_DIRECTION", edgeId="e-sanchez-2"),
        _op("SET_SIGNAL_PHASE", junctionId="j-cruce-9"),
    ]
    assert [p["id"] for p in resolve_places(_index(), ops)] == [
        "e-paseo-1",
        "e-sanchez-2",
        "j-cruce-9",
    ]


def test_names_with_markup_hidden_characters_or_too_long_are_unsafe() -> None:
    for name in ("a<b", "a\u200bb", "a\x1b[31m", "x" * 101, "", "  ", None, 5):
        assert not is_safe_name(name)
    assert is_safe_name("Avenida Revolución")


def test_same_place_compares_every_field_and_ignores_cross_street_order() -> None:
    place = {"kind": "ROAD_SEGMENT", "id": "e", "networkRevisionId": REVISION, "displayName": "A"}
    assert same_place(place, dict(place))
    assert not same_place(place, {**place, "displayName": "B"})
    assert not same_place(place, {k: v for k, v in place.items() if k != "displayName"})
    assert not same_place(place, {**place, "crossStreets": ["X"]})
    both = {**place, "crossStreets": ["X", "Y"]}
    assert same_place(both, {**place, "crossStreets": ["Y", "X"]})
