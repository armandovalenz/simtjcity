"""AI Helper focus tools (DC-53): context block, get_focus_area, find_streets, signal programs.
SYNTHETIC scripted model and the Fixture_Api FAKE (the Zona Río fixture roads have no street names
and the baseline run has no edge metrics, so the tests add labeled synthetic ones).
"""

import json
from typing import Any, Final

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import parse_contract

from simtj_planning_agent.helper.chat import HelperResult, run_helper_chat
from simtj_planning_agent.helper.focus import (
    congestion_class,
    congestion_rank,
    name_matches,
    normalize_name,
)
from simtj_planning_agent.helper.prompts import map_context
from simtj_planning_agent.testing.fixture_api import FixtureApi
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    SIGNALIZED_JUNCTION,
    SUB_A,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scripted_model import ScriptedModel, text_turn, tool_turn

TOKEN = make_token(SUB_A)
RUN: Final = {
    "scenarioId": "scn-zona-rio-a",
    "scenarioVersionId": "v000002",
    "runId": "run-fixture-zona-rio-base",
}
CENTER: Final = [-117.0280101, 32.5262971]
BOUNDS: Final = [-117.03, 32.5245, -117.026, 32.528]
FOCUS: Final = {"center": CENTER, "zoom": 17.24, "bounds": BOUNDS, "bearing": 10, "pitch": 30}
NAMES: Final = {
    "29511754#4": "Avenida Sintética Uno",
    "776469296#0": "Glorieta Monumento Cuauhtémoc",
}
METRICS: Final = [
    {
        "edgeId": "29511754#4",
        "meanSpeedMps": 1,
        "meanWaitingTimeSeconds": 41.5,
        "occupancyPercent": 31,
    },
    {
        "edgeId": "788663356",
        "meanSpeedMps": 3,
        "meanWaitingTimeSeconds": 18.2,
        "occupancyPercent": 12,
    },
    {
        "edgeId": "26103472#0",
        "meanSpeedMps": 6,
        "meanWaitingTimeSeconds": 4.1,
        "occupancyPercent": 3,
    },
]


def _context(**extra: Any) -> dict[str, Any]:
    return {
        "selectedEdgeIds": [],
        "selectedJunctionIds": [],
        "selectedTransitRouteIds": [],
        "focus": FOCUS,
        **extra,
    }


def _chat(
    turns: list[dict[str, Any]], api: FixtureApi | None = None, **request: Any
) -> tuple[HelperResult, ScriptedModel, FixtureApi]:
    world = api or helper_api(edge_names=NAMES)
    deps, model = make_deps(world, turns)
    body = chat_request(**{"context": _context(), **request})
    return run_helper_chat(body, TOKEN, CORRELATION_ID, deps), model, world


def _payloads(model: ScriptedModel) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for message in model.requests[-1]["messages"]:
        for block in message["content"]:
            if "toolResult" in block:
                for item in block["toolResult"]["content"]:
                    text = item["text"]
                    out.append(json.loads(text[text.index(">") + 1 : text.rindex("</simtj-data")]))
    return out


def _user_text(model: ScriptedModel) -> str:
    first = model.requests[0]["messages"][0]["content"]
    return " ".join(block["text"] for block in first if "text" in block)


def _world(metrics: list[dict[str, Any]] | None = METRICS) -> FixtureApi:
    api = helper_api(edge_names=NAMES)
    api.world.edge_metrics = metrics
    return api


# ---------------------------------------------------------------------------- context block


def test_the_map_context_block_carries_signals_and_a_rounded_focus() -> None:
    wire = chat_request(context=_context(selectedSignalIds=[SIGNALIZED_JUNCTION]))
    block = map_context(wire)
    assert block["selectedSignalIds"] == [SIGNALIZED_JUNCTION]
    assert block["focus"] == {
        "center": [-117.02801, 32.5263],
        "zoom": 17.2,
        "bounds": [-117.03, 32.5245, -117.026, 32.528],
    }  # no bearing or pitch


def test_a_client_without_signals_or_focus_still_gets_a_context_block() -> None:
    block = map_context(chat_request())
    assert block["selectedSignalIds"] == [] and block["focus"] is None


def test_the_model_sees_the_focus_and_the_selected_signal_as_data() -> None:
    _, model, _ = _chat(
        [text_turn("Ok.")],
        context=_context(selectedSignalIds=[SIGNALIZED_JUNCTION]),
    )
    text = _user_text(model)
    assert "selectedSignalIds" in text and SIGNALIZED_JUNCTION in text
    assert "-117.02801" in text and "17.2" in text


# ---------------------------------------------------------------------------- get_focus_area


def test_focus_area_lists_named_road_segments_ranked_by_whole_run_congestion() -> None:
    result, model, _ = _chat(
        [
            tool_turn("get_focus_area", "t1", {"rankBy": "congestion"}),
            text_turn("The busiest is 29511754#4, class Congested."),
        ],
        api=_world(),
        **RUN,
    )
    assert result.status == 200, result.body
    (payload,) = _payloads(model)
    segments = payload["roadSegments"]
    assert [s["edgeId"] for s in segments[:3]] == ["29511754#4", "788663356", "26103472#0"]
    assert [s["congestionClass"] for s in segments[:3]] == ["congested", "heavy", "moderate"]
    assert segments[0]["name"] == "Avenida Sintética Uno"
    assert payload["rankedBy"] == "congestion"
    assert payload["congestion"]["simulated"] and payload["congestion"]["wholeRun"]
    assert payload["congestion"]["syntheticDemand"] is True
    assert payload["roadSegmentsInArea"] >= payload["roadSegmentsListed"]
    cited = {(c["type"], c.get("edgeId") or c.get("runId")) for c in result.body["citations"]}
    assert ("run", RUN["runId"]) in cited and ("edge", "29511754#4") in cited
    assert all(c["type"] != "metric" for c in result.body["citations"])  # per-edge: uncited
    assert parse_contract("HelperChatResponse", result.body).ok


def test_focus_area_is_capped_and_every_listed_item_is_cited() -> None:
    result, model, _ = _chat(
        [tool_turn("get_focus_area", "t1", {"rankBy": "congestion"}), text_turn("Ok.")],
        api=_world(),
        **RUN,
    )
    (payload,) = _payloads(model)
    assert len(payload["roadSegments"]) <= 12 and len(payload["intersections"]) <= 6
    assert len(result.body["citations"]) <= 20
    listed = {s["edgeId"] for s in payload["roadSegments"]} | {
        j["junctionId"] for j in payload["intersections"]
    }
    cited = {c.get("edgeId") or c.get("junctionId") for c in result.body["citations"]}
    assert listed <= cited


def test_without_a_run_there_is_no_congestion_and_it_says_why() -> None:
    _, model, _ = _chat([tool_turn("get_focus_area", "t1", {}), text_turn("No run is open.")])
    (payload,) = _payloads(model)
    assert payload["congestion"] == {"available": False, "reason": "NO_RUN"}
    assert all("congestionClass" not in s for s in payload["roadSegments"])
    assert payload["rankedBy"] == "distance"


def test_a_run_without_edge_metrics_is_reported_as_such() -> None:
    _, model, _ = _chat(
        [tool_turn("get_focus_area", "t1", {"rankBy": "congestion"}), text_turn("Ok.")],
        api=_world(None),
        **RUN,
    )
    (payload,) = _payloads(model)
    assert payload["congestion"] == {"available": False, "reason": "NO_EDGE_METRICS"}


def test_without_a_focus_the_tool_says_there_is_none() -> None:
    result, model, _ = _chat(
        [tool_turn("get_focus_area", "t1", {}), text_turn("I do not know where you look.")],
        context={
            "selectedEdgeIds": [],
            "selectedJunctionIds": [],
            "selectedTransitRouteIds": [],
        },
    )
    assert result.status == 200
    assert _payloads(model) == [{"available": False, "reason": "NO_FOCUS"}]


def test_a_smaller_radius_narrows_the_area() -> None:
    _, model, _ = _chat(
        [
            tool_turn("get_focus_area", "t1", {}),
            tool_turn("get_focus_area", "t2", {"radiusMeters": 30}),
            text_turn("Ok."),
        ]
    )
    wide, narrow = _payloads(model)
    assert narrow["roadSegmentsInArea"] < wide["roadSegmentsInArea"]
    assert narrow["areaRadiusMeters"] == 30


@pytest.mark.parametrize(
    "args",
    [
        {"radiusMeters": 5},
        {"radiusMeters": 5000},
        {"radiusMeters": "100"},
        {"rankBy": "danger"},
        {"center": [0, 0]},
    ],
)
def test_the_model_cannot_pass_coordinates_or_a_bad_radius(args: dict[str, Any]) -> None:
    """Unknown arguments are ignored, so a model-supplied centre never moves the area."""
    _, model, _ = _chat([tool_turn("get_focus_area", "t1", args), text_turn("Ok.")])
    (payload,) = _payloads(model)
    if "center" in args:
        assert payload["focusCenter"] == [-117.02801, 32.5263]
    else:
        assert payload["error"]["code"] == "INVALID_INPUT"


def test_the_run_is_the_bound_one_and_never_a_model_argument() -> None:
    _, model, api = _chat(
        [tool_turn("get_focus_area", "t1", {"runId": "run-other"}), text_turn("Ok.")],
        api=_world(),
        **RUN,
    )
    (payload,) = _payloads(model)
    assert payload["congestion"]["runId"] == RUN["runId"]
    assert all("run-other" not in str(r.url) for r in api.requests)


def test_a_failed_run_gives_no_congestion() -> None:
    from simtj_planning_agent.testing.scenario_world import failed_run  # noqa: PLC0415

    api = _world()
    run = failed_run()
    api.world.extra_runs.append(run)
    _, model, _ = _chat(
        [tool_turn("get_focus_area", "t1", {"rankBy": "congestion"}), text_turn("Ok.")],
        api=api,
        scenarioId=RUN["scenarioId"],
        scenarioVersionId=RUN["scenarioVersionId"],
        runId=run["runId"],
    )
    (payload,) = _payloads(model)
    assert payload["congestion"] == {"available": False, "reason": "RUN_NOT_SUCCEEDED"}


# ---------------------------------------------------------------------------- find_streets


def test_find_streets_matches_a_roundabout_name_ignoring_case_and_accents() -> None:
    result, model, _ = _chat(
        [
            tool_turn("find_streets", "t1", {"name": "MONUMENTO cuauhtemoc"}),
            text_turn("There is a matching roundabout."),
        ]
    )
    assert result.status == 200
    (payload,) = _payloads(model)
    (street,) = payload["streets"]
    assert street["name"] == "Glorieta Monumento Cuauhtémoc"
    assert street["sampleRoadSegments"][0]["edgeId"] == "776469296#0"
    assert len(street["centerPosition"]) == 2 and "distanceFromFocusCenterM" in street
    assert "basemap" in payload["note"]
    assert {c["edgeId"] for c in result.body["citations"] if c["type"] == "edge"} == {"776469296#0"}


def test_find_streets_with_no_match_returns_the_landmark_note_and_no_citations() -> None:
    result, model, _ = _chat(
        [tool_turn("find_streets", "t1", {"name": "Plaza Río"}), text_turn("Please select it.")]
    )
    (payload,) = _payloads(model)
    assert payload["streets"] == [] and payload["matchingRoadSegments"] == 0
    assert "basemap" in payload["note"]
    assert result.body["citations"] == []


@pytest.mark.parametrize("name", ["", "   ", "x" * 65, 7])
def test_find_streets_rejects_a_bad_name(name: Any) -> None:
    _, model, _ = _chat([tool_turn("find_streets", "t1", {"name": name}), text_turn("Ok.")])
    (payload,) = _payloads(model)
    assert payload["error"]["code"] == "INVALID_INPUT"


def test_find_streets_without_a_network_revision_says_so() -> None:
    deps, model = make_deps(
        helper_api(edge_names=NAMES),
        [tool_turn("find_streets", "t1", {"name": "a"}), text_turn(".")],
    )
    body = chat_request(
        context={"selectedEdgeIds": [], "selectedJunctionIds": [], "selectedTransitRouteIds": []}
    )
    body.pop("areaId")
    body.pop("networkRevisionId")
    run_helper_chat(body, TOKEN, CORRELATION_ID, deps)
    assert _payloads(model) == [{"available": False, "reason": "NO_NETWORK_REVISION"}]


# ---------------------------------------------------------------------------- signal programs


def test_selected_signals_are_read_directly_and_cited_as_traffic_signals() -> None:
    result, model, _ = _chat(
        [tool_turn("get_signal_programs", "t1", {}), text_turn("Cycle of 90 seconds.")],
        context=_context(selectedSignalIds=[SIGNALIZED_JUNCTION]),
    )
    (payload,) = _payloads(model)
    (program,) = payload["programs"]
    assert program["signalId"] == SIGNALIZED_JUNCTION and program["cycleSeconds"] == 90
    assert result.body["citations"] == [
        {
            "type": "trafficSignal",
            "signalId": SIGNALIZED_JUNCTION,
            "networkRevisionId": "net-fixture-zona-rio-v1",
            "source": "NETWORK_REVISION",
        }
    ]
    assert parse_contract("HelperChatResponse", result.body).ok


def test_a_signal_id_that_is_not_a_signalized_junction_is_not_found_and_not_cited() -> None:
    result, model, _ = _chat(
        [
            tool_turn(
                "get_signal_programs", "t1", {"signalIds": ["no-such-signal", "10683011689"]}
            ),
            text_turn("Not found."),
        ]
    )
    (payload,) = _payloads(model)
    assert payload["programs"] == []
    assert set(payload["notFound"]) == {"no-such-signal", "10683011689"}
    assert result.body["citations"] == []


def test_junction_ids_still_work_and_cite_the_junction() -> None:
    result, model, _ = _chat(
        [
            tool_turn("get_signal_programs", "t1", {"junctionIds": [SIGNALIZED_JUNCTION]}),
            text_turn("Cycle of 90 seconds."),
        ]
    )
    (payload,) = _payloads(model)
    assert payload["programs"][0]["cycleSeconds"] == 90 and "signalId" not in payload["programs"][0]
    assert [c["type"] for c in result.body["citations"]] == ["junction"]


# ---------------------------------------------------------------------------- pure helpers


@pytest.mark.parametrize(
    ("occupancy", "expected"),
    [
        (None, "noData"),
        (0, "free"),
        (1.99, "free"),
        (2, "moderate"),
        (10, "heavy"),
        (25, "congested"),
    ],
)
def test_congestion_class_matches_the_overlay_breakpoints(occupancy: float, expected: str) -> None:
    assert congestion_class(occupancy) == expected


@given(a=st.floats(0, 100), b=st.floats(0, 100))
def test_property_congestion_class_is_non_decreasing(a: float, b: float) -> None:
    """Property: a higher occupancy never gets a lower class (as ``levelForValue`` in TS)."""
    low, high = sorted((a, b))
    assert congestion_rank(congestion_class(low)) <= congestion_rank(congestion_class(high))


@given(st.text(max_size=40))
def test_property_a_name_always_matches_itself_in_any_case(name: str) -> None:
    """Property: a street name found by its own words, upper or lower case, accents folded."""
    if normalize_name(name):
        assert name_matches(name.upper(), name) and name_matches(name.lower(), name)
