"""DC-49: the AI Helper chat and memory contracts (Python side).
Mirrors ``src/ai/helper-chat.test.ts``: the refinements, the closed UI action union, the
disclosure literals, and two properties over the refinement twins. The ``valid/`` and
``invalid/`` fixtures of every Helper contract are walked by ``test_fixtures.py``; this file
adds the rules those fixtures do not enumerate.
"""

from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts import (
    HELPER_ACTIVE_TOOLS,
    HELPER_CITATION_SOURCES,
    HELPER_DISCLOSURE,
    HELPER_MEMORY_CLEAR_SCOPES,
    HELPER_MEMORY_KINDS,
    HELPER_PLAYBACK_LAYERS,
    HELPER_PLAYBACK_MODES,
    HELPER_PLAYBACK_VIEWS,
    HELPER_UI_ACTION_TYPES,
)
from simtj_contracts.validation import parse_contract

SESSION_ID = "session-0123456789abcdef"
IDEMPOTENCY_KEY = "idem-0123456789abcdef"
CORRELATION_ID = "11111111-2222-3333-4444-555555555555"
EMPTY_CONTEXT: dict[str, Any] = {
    "selectedEdgeIds": [],
    "selectedJunctionIds": [],
    "selectedTransitRouteIds": [],
}
REQUEST: dict[str, Any] = {
    "projectId": "prj-demo",
    "sessionId": SESSION_ID,
    "idempotencyKey": IDEMPOTENCY_KEY,
    "message": "What is a junction?",
    "locale": "en-US",
    "context": EMPTY_CONTEXT,
}
RESPONSE: dict[str, Any] = {
    "sessionId": SESSION_ID,
    "reply": "A junction is where edges meet.",
    "citations": [
        {
            "type": "junction",
            "junctionId": "j-12",
            "networkRevisionId": "net-osm001",
            "source": "NETWORK_REVISION",
        }
    ],
    "uiActions": [{"type": "highlightTransitRoutes", "routeIds": ["bus-01"]}],
    "disclosure": "AI",
    "correlationId": CORRELATION_ID,
}


def _pairs(contract: str, doc: object) -> set[tuple[str, str]]:
    result = parse_contract(contract, doc)
    if result.ok:
        return set()
    assert result.issues is not None
    return {(fe.path, fe.code) for fe in result.issues.field_errors}


def test_constants_match_the_contract_vocabulary() -> None:
    assert HELPER_DISCLOSURE == "AI"
    assert tuple(HELPER_UI_ACTION_TYPES) == (
        "highlightTransitRoutes",
        "reviewScenarioProposal",
        "showDelegation",
    )
    assert tuple(HELPER_MEMORY_KINDS) == (
        "summary",
        "semantic",
        "preference",
        "DELEGATION_RECOMMENDATION",
    )
    assert tuple(HELPER_MEMORY_CLEAR_SCOPES) == ("ALL", "SELECTED")
    assert tuple(HELPER_ACTIVE_TOOLS) == ("SELECT", "DIRECTION", "SIGNAL", "TRANSIT")
    assert "MEMORY" not in HELPER_CITATION_SOURCES


def test_valid_request_and_response_parse() -> None:
    assert _pairs("HelperChatRequest", REQUEST) == set()
    assert _pairs("HelperChatResponse", RESPONSE) == set()


def test_unknown_ui_action_type_is_rejected() -> None:
    doc = {**RESPONSE, "uiActions": [{"type": "applyPatchSet", "routeIds": ["bus-01"]}]}
    assert ("/uiActions/0/type", "INVALID_ENUM") in _pairs("HelperChatResponse", doc)


def test_citation_from_memory_is_rejected() -> None:
    citation = {**RESPONSE["citations"][0], "source": "MEMORY"}
    doc = {**RESPONSE, "citations": [citation]}
    assert ("/citations/0/source", "INVALID_ENUM") in _pairs("HelperChatResponse", doc)


def test_disclosure_must_be_ai() -> None:
    doc = {**RESPONSE, "disclosure": "HUMAN"}
    assert ("/disclosure", "INVALID_ENUM") in _pairs("HelperChatResponse", doc)


def test_selected_edge_without_network_revision_is_an_invariant_violation() -> None:
    doc = {**REQUEST, "context": {**EMPTY_CONTEXT, "selectedEdgeIds": ["edge-105"]}}
    assert _pairs("HelperChatRequest", doc) == {("/networkRevisionId", "INVARIANT_VIOLATED")}
    with_revision = {**doc, "networkRevisionId": "net-osm001"}
    assert _pairs("HelperChatRequest", with_revision) == set()


def test_transit_route_selection_alone_needs_no_network_revision() -> None:
    doc = {**REQUEST, "context": {**EMPTY_CONTEXT, "selectedTransitRouteIds": ["bus-01"]}}
    assert _pairs("HelperChatRequest", doc) == set()


def test_memory_record_rejects_metric_and_identity_fields() -> None:
    record = {
        "memoryId": "mem-1",
        "kind": "summary",
        "text": "x",
        "createdAt": "2026-11-12T18:30:00Z",
    }
    assert _pairs("HelperMemoryRecord", record) == set()
    assert _pairs("HelperMemoryRecord", {**record, "meanTravelTimeSeconds": 1}) == {
        ("/meanTravelTimeSeconds", "UNDECLARED_PROPERTY")
    }
    assert _pairs("HelperMemoryRecord", {**record, "email": "a@example.com"}) == {
        ("/email", "UNDECLARED_PROPERTY")
    }


def test_memory_listing_is_context_only() -> None:
    doc = {
        "projectId": "prj-demo",
        "records": [],
        "nextCursor": None,
        "contextOnly": False,
        "disclosure": "AI",
        "correlationId": CORRELATION_ID,
    }
    assert ("/contextOnly", "INVALID_ENUM") in _pairs("HelperMemoryListResponse", doc)


@pytest.mark.parametrize(
    ("scope", "record_ids", "expected"),
    [
        ("ALL", None, set()),
        ("SELECTED", ["mem-1"], set()),
        ("SELECTED", None, {("/recordIds", "INVARIANT_VIOLATED")}),
        ("ALL", ["mem-1"], {("/recordIds", "INVARIANT_VIOLATED")}),
        ("SELECTED", [], {("/recordIds", "TOO_FEW_ITEMS")}),
    ],
)
def test_clear_request_record_ids_follow_scope(
    scope: str, record_ids: list[str] | None, expected: set[tuple[str, str]]
) -> None:
    doc: dict[str, Any] = {
        "projectId": "prj-demo",
        "scope": scope,
        "idempotencyKey": IDEMPOTENCY_KEY,
    }
    if record_ids is not None:
        doc["recordIds"] = record_ids
    assert _pairs("HelperMemoryClearRequest", doc) == expected


@given(
    edges=st.lists(st.sampled_from(["e1", "-e2", "e3#1"]), max_size=3),
    junctions=st.lists(st.sampled_from(["j1", ":c_0"]), max_size=2),
    with_revision=st.booleans(),
)
def test_property_h2_network_feature_selection_needs_a_revision(
    edges: list[str], junctions: list[str], with_revision: bool
) -> None:
    """Property H2 (Validates: DC-49): selecting an edge or junction needs a network revision."""
    doc: dict[str, Any] = {
        **REQUEST,
        "context": {
            **EMPTY_CONTEXT,
            "selectedEdgeIds": edges,
            "selectedJunctionIds": junctions,
        },
    }
    if with_revision:
        doc["networkRevisionId"] = "net-osm001"
    needs = bool(edges or junctions)
    expected = (
        {("/networkRevisionId", "INVARIANT_VIOLATED")} if needs and not with_revision else set()
    )
    assert _pairs("HelperChatRequest", doc) == expected


@given(
    scope=st.sampled_from(["ALL", "SELECTED"]),
    record_ids=st.one_of(
        st.none(), st.lists(st.sampled_from(["m1", "m2", "m3"]), min_size=1, max_size=3)
    ),
)
def test_property_h3_record_ids_follow_scope(scope: str, record_ids: list[str] | None) -> None:
    """Property H3 (Validates: DC-49): ``recordIds`` is present exactly when scope is SELECTED."""
    doc: dict[str, Any] = {
        "projectId": "prj-demo",
        "scope": scope,
        "idempotencyKey": IDEMPOTENCY_KEY,
    }
    if record_ids is not None:
        doc["recordIds"] = record_ids
    ok = (record_ids is not None) == (scope == "SELECTED")
    expected = set() if ok else {("/recordIds", "INVARIANT_VIOLATED")}
    assert _pairs("HelperMemoryClearRequest", doc) == expected


# --- DC-51: scenario context and scenario citations -------------------------------------
NR = "net-osm001"
METRIC_CITATION: dict[str, Any] = {
    "type": "metric",
    "metric": "meanTravelTimeSeconds",
    "runId": "run-001",
    "networkRevisionId": NR,
    "source": "RESULT_MANIFEST",
}


def test_scenario_version_without_scenario_is_an_invariant_violation() -> None:
    doc = {**REQUEST, "scenarioVersionId": "v000002"}
    assert _pairs("HelperChatRequest", doc) == {("/scenarioId", "INVARIANT_VIOLATED")}
    assert _pairs("HelperChatRequest", {**doc, "scenarioId": "scn-001"}) == set()
    assert _pairs("HelperChatRequest", {**REQUEST, "scenarioId": "scn-001"}) == set()


@pytest.mark.parametrize(
    "citation",
    [
        {
            "type": "scenario",
            "scenarioId": "scn-001",
            "networkRevisionId": NR,
            "source": "SCENARIO",
        },
        {
            "type": "scenarioVersion",
            "scenarioId": "scn-001",
            "scenarioVersionId": "v000002",
            "networkRevisionId": NR,
            "source": "SCENARIO_VERSION",
        },
        {
            "type": "demandRevision",
            "demandRevisionId": "demand-001",
            "networkRevisionId": NR,
            "source": "DEMAND_REVISION",
        },
        {
            "type": "zoneSet",
            "zoneSetRevisionId": "zones-001",
            "networkRevisionId": NR,
            "source": "ZONE_SET",
        },
        {"type": "run", "runId": "run-001", "networkRevisionId": NR, "source": "RUN"},
        METRIC_CITATION,
    ],
)
def test_scenario_citations_parse(citation: dict[str, Any]) -> None:
    assert _pairs("HelperChatResponse", {**RESPONSE, "citations": [citation]}) == set()


@pytest.mark.parametrize(
    ("citation", "expected"),
    [
        ({**METRIC_CITATION, "source": "RUN"}, ("/citations/0/source", "INVALID_ENUM")),
        ({**METRIC_CITATION, "source": "MEMORY"}, ("/citations/0/source", "INVALID_ENUM")),
        ({**METRIC_CITATION, "metric": "averageSpeed"}, ("/citations/0/metric", "INVALID_ENUM")),
        (
            {k: v for k, v in METRIC_CITATION.items() if k != "runId"},
            ("/citations/0/runId", "REQUIRED"),
        ),
        ({**METRIC_CITATION, "runId": "scn-001"}, ("/citations/0/runId", "INVALID_FORMAT")),
    ],
)
def test_metric_citation_comes_from_a_result_manifest(
    citation: dict[str, Any], expected: tuple[str, str]
) -> None:
    assert _pairs("HelperChatResponse", {**RESPONSE, "citations": [citation]}) == {expected}


# --- DC-52: replay playback context -------------------------------------------------------
PLAYBACK: dict[str, Any] = {
    "mode": "REPLAY",
    "view": "3D",
    "simTimeSeconds": 120.5,
    "durationSeconds": 900,
    "playbackRate": 1,
    "paused": False,
    "layers": ["congestion", "signals"],
}


def _with_playback(playback: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return {
        **REQUEST,
        "scenarioId": "scn-001",
        "runId": "run-001",
        "context": {**EMPTY_CONTEXT, "playback": playback},
        **extra,
    }


def test_playback_context_parses_and_old_requests_still_do() -> None:
    assert _pairs("HelperChatRequest", _with_playback(PLAYBACK)) == set()
    assert (
        _pairs("HelperChatRequest", _with_playback({**PLAYBACK, "followedVehicleId": "veh-12"}))
        == set()
    )
    assert _pairs("HelperChatRequest", REQUEST) == set()


def test_run_without_scenario_is_an_invariant_violation() -> None:
    doc = {**REQUEST, "runId": "run-001"}
    assert _pairs("HelperChatRequest", doc) == {("/scenarioId", "INVARIANT_VIOLATED")}
    assert _pairs("HelperChatRequest", {**doc, "scenarioId": "scn-001"}) == set()


def test_playback_without_run_is_an_invariant_violation() -> None:
    doc = _with_playback(PLAYBACK)
    del doc["runId"]
    assert _pairs("HelperChatRequest", doc) == {("/runId", "INVARIANT_VIOLATED")}


@pytest.mark.parametrize(
    ("playback", "path", "code"),
    [
        ({**PLAYBACK, "mode": "PAUSED"}, "/context/playback/mode", "INVALID_ENUM"),
        ({**PLAYBACK, "view": "4D"}, "/context/playback/view", "INVALID_ENUM"),
        ({**PLAYBACK, "playbackRate": 0.1}, "/context/playback/playbackRate", "OUT_OF_RANGE"),
        ({**PLAYBACK, "playbackRate": 32}, "/context/playback/playbackRate", "OUT_OF_RANGE"),
        ({**PLAYBACK, "layers": ["buildings"]}, "/context/playback/layers/0", "INVALID_ENUM"),
        ({**PLAYBACK, "simTimeSeconds": -1}, "/context/playback/simTimeSeconds", "OUT_OF_RANGE"),
        ({**PLAYBACK, "simTimeSeconds": 7201}, "/context/playback/simTimeSeconds", "OUT_OF_RANGE"),
        ({**PLAYBACK, "durationSeconds": 10}, "/context/playback/durationSeconds", "OUT_OF_RANGE"),
        ({**PLAYBACK, "note": "free text"}, "/context/playback/note", "UNDECLARED_PROPERTY"),
    ],
)
def test_playback_context_rejections(playback: dict[str, Any], path: str, code: str) -> None:
    assert _pairs("HelperChatRequest", _with_playback(playback)) == {(path, code)}


def test_playback_vocabularies() -> None:
    assert HELPER_PLAYBACK_MODES == ("REPLAY", "LIVE")
    assert HELPER_PLAYBACK_VIEWS == ("2D", "3D")
    assert HELPER_PLAYBACK_LAYERS == ("congestion", "lanes", "arrows", "signals", "pedestrians")


FOCUS: dict[str, Any] = {
    "center": [-117.0178, 32.5296],
    "zoom": 16.5,
    "bearing": 30,
    "pitch": 55,
    "bounds": [-117.022, 32.527, -117.014, 32.532],
}


def _with_context(extra: dict[str, Any], network_revision: bool = False) -> dict[str, Any]:
    doc: dict[str, Any] = {**REQUEST, "context": {**EMPTY_CONTEXT, **extra}}
    if network_revision:
        doc["networkRevisionId"] = "net-osm001"
    return doc


def test_signals_and_focus_parse_and_old_requests_still_do() -> None:
    doc = _with_context({"selectedSignalIds": ["tls-12"], "focus": FOCUS}, network_revision=True)
    assert _pairs("HelperChatRequest", doc) == set()
    assert _pairs("HelperChatRequest", REQUEST) == set()
    assert _pairs("HelperChatContext", {**EMPTY_CONTEXT, "focus": FOCUS}) == set()


@pytest.mark.parametrize("extra", [{"selectedSignalIds": ["tls-12"]}, {"focus": FOCUS}])
def test_signal_or_focus_without_network_revision_is_an_invariant_violation(
    extra: dict[str, Any],
) -> None:
    assert _pairs("HelperChatRequest", _with_context(extra)) == {
        ("/networkRevisionId", "INVARIANT_VIOLATED")
    }


@pytest.mark.parametrize(
    ("focus", "path", "code"),
    [
        (
            {**FOCUS, "bounds": [-117.014, 32.527, -117.022, 32.532]},
            "/context/focus/bounds",
            "INVARIANT_VIOLATED",
        ),
        (
            {**FOCUS, "bounds": [-117.022, 32.532, -117.014, 32.527]},
            "/context/focus/bounds",
            "INVARIANT_VIOLATED",
        ),
        (
            {**FOCUS, "bounds": [-117.2, 32.5, -116.9, 32.6]},
            "/context/focus/bounds",
            "INVARIANT_VIOLATED",
        ),
        (
            {**FOCUS, "bounds": [-180.05, 32.5, -179.95, 32.6]},
            "/context/focus/bounds/0",
            "OUT_OF_RANGE",
        ),
        ({**FOCUS, "center": [-117, 91]}, "/context/focus/center/1", "OUT_OF_RANGE"),
        ({**FOCUS, "zoom": 25}, "/context/focus/zoom", "OUT_OF_RANGE"),
        ({**FOCUS, "bearing": 361}, "/context/focus/bearing", "OUT_OF_RANGE"),
        ({**FOCUS, "pitch": 86}, "/context/focus/pitch", "OUT_OF_RANGE"),
        ({**FOCUS, "label": "near the mall"}, "/context/focus/label", "UNDECLARED_PROPERTY"),
    ],
)
def test_focus_rejections(focus: dict[str, Any], path: str, code: str) -> None:
    doc = _with_context({"focus": focus}, network_revision=True)
    assert _pairs("HelperChatRequest", doc) == {(path, code)}


def test_focus_bounds_issue_is_at_focus_bounds_on_a_bare_context() -> None:
    context = {**EMPTY_CONTEXT, "focus": {**FOCUS, "bounds": [-117.014, 32.527, -117.022, 32.532]}}
    assert _pairs("HelperChatContext", context) == {("/focus/bounds", "INVARIANT_VIOLATED")}


@pytest.mark.parametrize(
    ("source", "ok"),
    [("NETWORK_REVISION", True), ("PATCH_SET", True), ("RUN", False), ("TRANSIT_CATALOG", False)],
)
def test_traffic_signal_citation_sources(source: str, ok: bool) -> None:
    citation = {
        "type": "trafficSignal",
        "signalId": "tls-12",
        "networkRevisionId": "net-osm001",
        "source": source,
    }
    pairs = _pairs("HelperChatResponse", {**RESPONSE, "citations": [citation]})
    assert pairs == (set() if ok else {("/citations/0/source", "INVALID_ENUM")})


# --- DC-58: selected zones and Desire_Lines --------------------------------------------

LINE: dict[str, str] = {"originZoneId": "zone-centro", "destinationZoneId": "zone-otay"}


def _with_zones(extra: dict[str, Any], zone_set: bool = False) -> dict[str, Any]:
    doc: dict[str, Any] = {**REQUEST, "context": {**EMPTY_CONTEXT, **extra}}
    if zone_set:
        doc["zoneSetRevisionId"] = "zones-demo001"
    return doc


def test_zone_and_desire_line_selection_parses_with_a_zone_set() -> None:
    doc = _with_zones({"selectedZoneIds": ["zone-centro"], "selectedDesireLines": [LINE]}, True)
    assert _pairs("HelperChatRequest", doc) == set()
    assert _pairs("HelperChatContext", doc["context"]) == set()


def test_requests_without_the_zone_fields_parse_unchanged() -> None:
    assert _pairs("HelperChatRequest", REQUEST) == set()
    empty = _with_zones({"selectedZoneIds": [], "selectedDesireLines": []})
    assert _pairs("HelperChatRequest", empty) == set()


@pytest.mark.parametrize(
    "extra", [{"selectedZoneIds": ["zone-centro"]}, {"selectedDesireLines": [LINE]}]
)
def test_zone_or_desire_line_without_zone_set_is_an_invariant_violation(
    extra: dict[str, Any],
) -> None:
    assert _pairs("HelperChatRequest", _with_zones(extra)) == {
        ("/zoneSetRevisionId", "INVARIANT_VIOLATED")
    }


@pytest.mark.parametrize(
    ("extra", "path", "code"),
    [
        (
            {"selectedDesireLines": [{**LINE, "destinationZoneId": "zone-centro"}]},
            "/context/selectedDesireLines/0",
            "INVARIANT_VIOLATED",
        ),
        (
            {"selectedDesireLines": [{**LINE, "vehiclesPerHour": 120}]},
            "/context/selectedDesireLines/0/vehiclesPerHour",
            "UNDECLARED_PROPERTY",
        ),
        (
            {"selectedDesireLines": [{"originZoneId": "zone-centro"}]},
            "/context/selectedDesireLines/0/destinationZoneId",
            "REQUIRED",
        ),
        (
            {"selectedZoneIds": [f"zone-{i}" for i in range(51)]},
            "/context/selectedZoneIds",
            "TOO_MANY_ITEMS",
        ),
        (
            {"selectedDesireLines": [{**LINE, "originZoneId": f"z{i}"} for i in range(51)]},
            "/context/selectedDesireLines",
            "TOO_MANY_ITEMS",
        ),
        ({"selectedZoneIds": ["zone centro"]}, "/context/selectedZoneIds/0", "INVALID_FORMAT"),
        ({"selectedZoneIds": ["z" * 129]}, "/context/selectedZoneIds/0", "TOO_LONG"),
    ],
)
def test_zone_selection_rejections(extra: dict[str, Any], path: str, code: str) -> None:
    assert (path, code) in _pairs("HelperChatRequest", _with_zones(extra, True))


def test_bounds_are_inclusive_at_max_helper_id_list() -> None:
    zones = [f"zone-{i}" for i in range(50)]
    lines = [{**LINE, "originZoneId": f"z{i}"} for i in range(50)]
    doc = _with_zones({"selectedZoneIds": zones, "selectedDesireLines": lines}, True)
    assert _pairs("HelperChatRequest", doc) == set()


def test_same_zone_desire_line_is_at_the_pair_on_a_bare_context() -> None:
    context = {
        **EMPTY_CONTEXT,
        "selectedDesireLines": [LINE, {**LINE, "originZoneId": "zone-otay"}],
    }
    assert _pairs("HelperChatContext", context) == {
        ("/selectedDesireLines/1", "INVARIANT_VIOLATED")
    }


_ZONES = st.sampled_from(["zone-centro", "zone-otay", "zone-gw-north-1"])


@given(
    zones=st.one_of(st.none(), st.lists(_ZONES, max_size=3)),
    lines=st.one_of(
        st.none(),
        st.lists(st.tuples(_ZONES, _ZONES).filter(lambda pair: pair[0] != pair[1]), max_size=3),
    ),
    with_zone_set=st.booleans(),
)
def test_property_h7_zone_selection_needs_a_zone_set(
    zones: list[str] | None, lines: list[tuple[str, str]] | None, with_zone_set: bool
) -> None:
    """Property H7 (Validates: DC-58): a selected zone or Desire_Line needs a zone set, and an
    absent or empty list needs nothing."""
    extra: dict[str, Any] = {}
    if zones is not None:
        extra["selectedZoneIds"] = zones
    if lines is not None:
        extra["selectedDesireLines"] = [
            {"originZoneId": o, "destinationZoneId": d} for o, d in lines
        ]
    needs = bool(zones) or bool(lines)
    expected = (
        {("/zoneSetRevisionId", "INVARIANT_VIOLATED")} if needs and not with_zone_set else set()
    )
    assert _pairs("HelperChatRequest", _with_zones(extra, with_zone_set)) == expected
