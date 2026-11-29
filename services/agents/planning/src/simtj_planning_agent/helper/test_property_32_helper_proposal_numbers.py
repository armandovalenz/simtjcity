"""Property 32: the numbers of a proposal turn come from the user, the operations or the tool.

MODEL MODE: SYNTHETIC scripted model; the numeric guard, the Computed_Change and the draft
checks are the real code. The expected numbers are recomputed here from the fixture phases and
headways, not by the code under test.

*For all* signal-phase and headway drafts (a phase of the fixture signal with a duration of 1 to
300 seconds, a route with a headway of 1 to 120 minutes), draft rationales (plain, quoting grounded
numbers, inventing a number) and reply texts (quoting only grounded numbers, adding one invented
number, putting a grounded number in a sentence that names a D-02 metric or a percentage):

1. the draft's ``computedChange`` equals the independently computed ``before``, ``after``, ``delta``
   and cycle total (``Decimal`` arithmetic, ``null`` ``before`` when there is none);
2. a reply whose every number is the user's, an operation parameter, or a Computed_Change number
   (a ``delta`` may be written without its sign) is accepted and returns the draft unchanged;
3. a rationale that adds any other number is refused by the tool and no draft is returned;
4. a reply with any other number, or a grounded number in a sentence about a D-02 metric or a
   percentage, ends in the safe ``UNGROUNDED_NUMBER`` reply with ``uiActions: []`` and no draft,
   after at most one repair turn, and its log count equals the offending tokens.

**Validates: Requirements 17.20, 17.21, 17.22, 17.23, 17.24, 17.16**
"""

from decimal import Decimal
from typing import Any, Final

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import MAX_SIGNAL_CYCLE_SECONDS

from simtj_planning_agent.helper.chat import run_helper_chat
from simtj_planning_agent.helper.proposal import PROPOSE_TOOL_NAME
from simtj_planning_agent.helper.safe_replies import UNVERIFIED_NUMBER_REPLIES
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    SIGNALIZED_JUNCTION,
    SUB_A,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scripted_model import text_turn, tool_turn

PHASES: Final = {"phase-0": 39, "phase-1": 6, "phase-2": 39, "phase-3": 6}  # fixture, 90 s cycle
HEADWAYS: Final = {"route-synth-1": 12, "route-synth-2": 20}  # SYNTHETIC routes of helper_api
CYCLE: Final = sum(PHASES.values())
CLEAN: Final = "The draft is ready for review. Nothing is applied or simulated."


def _invented(grounded: set[int]) -> int:
    """A number that no source of the turn supplies (the fixture ids and numbers are small)."""
    return next(n for n in range(5000, 9999) if n not in grounded)


def _signal(phase: str, seconds: int) -> dict[str, Any]:
    before = PHASES[phase]
    cycle_after = CYCLE - before + seconds
    return {
        "operation": {
            "type": "SET_SIGNAL_PHASE",
            "junctionId": SIGNALIZED_JUNCTION,
            "phaseId": phase,
            "durationSeconds": seconds,
        },
        "message": f"Set the green phase to {seconds} seconds",
        "change": [
            ("phaseDurationSeconds", before, seconds, seconds - before),
            ("cycleSeconds", CYCLE, cycle_after, cycle_after - CYCLE),
        ],
    }


def _headway(route: str, minutes: int) -> dict[str, Any]:
    before = HEADWAYS[route]
    return {
        "operation": {
            "type": "UPSERT_TRANSIT_ROUTE",
            "routeId": route,
            "mode": "BUS",
            "stopIds": ["stop-synth-1", "stop-synth-2"]
            if route == "route-synth-1"
            else ["stop-synth-3", "stop-synth-1"],
            "headwayMinutes": minutes,
        },
        "message": f"Set the headway of {route} to {minutes} minutes",
        "change": [("headwayMinutes", before, minutes, minutes - before)],
    }


# Small values are over-represented so that decreases (a negative ``delta``) are common.
# A signal value keeps the cycle allowed (the cycle pre-check refuses the rest, see
# ``test_signal_cycle.py``), so the largest value is the one that makes the cycle 300 s.
_SECONDS: Final = st.one_of(st.integers(1, 45), st.integers(1, 300))
_MINUTES: Final = st.one_of(st.integers(1, 25), st.integers(1, 120))
DRAFTS: Final = st.one_of(
    st.sampled_from(sorted(PHASES)).flatmap(
        lambda phase: st.builds(
            _signal,
            st.just(phase),
            _SECONDS.map(lambda s: min(s, MAX_SIGNAL_CYCLE_SECONDS - CYCLE + PHASES[phase])),
        )
    ),
    st.builds(_headway, st.sampled_from(sorted(HEADWAYS)), _MINUTES),
)


def _grounded(spec: dict[str, Any]) -> list[int]:
    """Every number a reply may quote: values, and deltas by magnitude, from the model above."""
    out: list[int] = []
    for _, before, after, delta in spec["change"]:
        out += [before, after, abs(delta)]
    return sorted(set(out))


@given(
    spec=DRAFTS,
    quoted=st.data(),
    rationale_kind=st.sampled_from(["plain", "quotes", "invents"]),
    reply_kind=st.sampled_from(["quotes", "invents", "metric", "percent"]),
)
def test_property_32_helper_proposal_numbers(
    spec: dict[str, Any], quoted: st.DataObject, rationale_kind: str, reply_kind: str
) -> None:
    grounded = _grounded(spec)
    pick = quoted.draw(st.lists(st.sampled_from(grounded), min_size=1, max_size=len(grounded)))
    # A decrease is written as a magnitude ("4 less"): always quote it, so the sign rule is tested.
    pick += [abs(d) for _, _, _, d in spec["change"] if d < 0 and abs(d) not in pick]
    invented = _invented(set(grounded))
    sentence = "Draft: " + ", ".join(str(n) for n in pick) + ". Nothing is applied or simulated."
    replies = {
        "quotes": [text_turn(sentence)],
        "invents": [
            text_turn(f"{sentence} Also {invented}."),
            text_turn(f"{sentence} Also {invented}."),
        ],
        "metric": [text_turn(f"The total delay is {pick[0]} seconds.")] * 2,
        "percent": [text_turn(f"That is {pick[0]} percent.")] * 2,
    }
    rationale = {
        "plain": "As the user asked.",
        "quotes": f"Changes {pick[0]} as the user asked.",
        "invents": f"Changes {invented} as the user asked.",
    }[rationale_kind]
    call = tool_turn(
        PROPOSE_TOOL_NAME, "tp", {"operations": [spec["operation"]], "rationale": rationale}
    )
    turns = (
        [call, *replies[reply_kind]] if rationale_kind != "invents" else [call, text_turn(CLEAN)]
    )
    request = chat_request(
        message=spec["message"],
        scenarioId="scn-zona-rio-a",
        scenarioVersionId="v000002",
        context={
            "activeTool": "SELECT",
            "selectedEdgeIds": [],
            "selectedJunctionIds": [],
            "selectedTransitRouteIds": [],
        },
    )
    deps, model = make_deps(helper_api(), turns)
    result = run_helper_chat(request, make_token(SUB_A), CORRELATION_ID, deps)
    drafts = [a for a in result.body["uiActions"] if a["type"] == "proposeScenarioEdit"]

    if rationale_kind == "invents":  # 3
        assert result.status == 200 and result.category is None and drafts == []
        return
    if reply_kind != "quotes":  # 4
        assert result.category == "UNGROUNDED_NUMBER" and result.status == 200
        assert result.body["reply"] == UNVERIFIED_NUMBER_REPLIES["en-US"]
        assert result.body["uiActions"] == [] and result.body["citations"] == []
        assert result.offending_tokens == 1  # the invented number, or the metric sentence's
        assert len(model.requests) == 3  # the call, the bad reply, exactly one repair turn
        return

    assert result.status == 200 and result.category is None  # 2
    assert len(model.requests) == 2 and result.body["reply"] == sentence
    [draft] = drafts
    expected = [{"field": f, "before": b, "after": a, "delta": d} for f, b, a, d in spec["change"]]
    got = [
        {k: c[k] for k in ("field", "before", "after", "delta")} for c in draft["computedChange"]
    ]
    assert [Decimal(str(g["after"])) for g in got] == [Decimal(e["after"]) for e in expected]  # 1
    assert [Decimal(str(g["before"])) for g in got] == [Decimal(e["before"]) for e in expected]
    assert [Decimal(str(g["delta"])) for g in got] == [Decimal(e["delta"]) for e in expected]
    assert [g["field"] for g in got] == [e["field"] for e in expected]
