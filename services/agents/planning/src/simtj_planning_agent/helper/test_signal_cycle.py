"""Signal cycle pre-check of ``propose_scenario_edit`` (option B, 2026-11-29).

Per edited junction, ``base`` is the cycle of the network revision and ``cycle`` the cycle after
the draft. Allowed inside ``[MIN_SIGNAL_CYCLE_SECONDS, MAX_SIGNAL_CYCLE_SECONDS]``; also allowed
(the validator's warning) when ``base`` was already outside on the same side and the draft does
not move it further out; otherwise refused with ``CYCLE_OUT_OF_RANGE``.

SYNTHETIC programs and a scripted model; nothing here says anything about live model behavior.
Properties use the project's default Hypothesis budget (WS-PBT: no ``@settings`` override).
"""

from decimal import Decimal
from typing import Any, Final

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import (
    MAX_SIGNAL_CYCLE_SECONDS,
    MAX_SIGNAL_PHASE_SECONDS,
    MIN_SIGNAL_CYCLE_SECONDS,
    MIN_SIGNAL_PHASE_SECONDS,
)

from simtj_planning_agent.helper.proposal import (
    CYCLE_OUT_OF_RANGE,
    REJECTION_CODES,
    cycle_within_rule,
    signal_cycle_rejections,
)
from simtj_planning_agent.helper.safe_replies import UNVERIFIED_NUMBER_REPLIES
from simtj_planning_agent.helper.test_proposal import (
    SCENARIO_ADMIN,
    proposals,
    propose,
    request,
    run,
    tool_results,
)
from simtj_planning_agent.testing.helper_support import helper_api
from simtj_planning_agent.testing.scripted_model import text_turn
from simtj_planning_agent.tools.roads import parse_roads

JUNCTION: Final = "682887788"
LOW: Final = MIN_SIGNAL_CYCLE_SECONDS
HIGH: Final = MAX_SIGNAL_CYCLE_SECONDS


def _roads(durations: list[int]) -> Any:
    phases = [{"phaseId": f"phase-{i}", "durationSeconds": d} for i, d in enumerate(durations)]
    return parse_roads(
        {
            "networkRevisionId": "net-test",
            "features": [
                {
                    "id": JUNCTION,
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [-117.0, 32.5]},
                    "properties": {"kind": "junction", "signalized": True, "signalPhases": phases},
                }
            ],
        }
    )


def _set(phase: int, seconds: int) -> dict[str, Any]:
    return {
        "type": "SET_SIGNAL_PHASE",
        "opId": f"op-{'a' * 12}",
        "junctionId": JUNCTION,
        "phaseId": f"phase-{phase}",
        "durationSeconds": seconds,
    }


def _distance(x: int) -> int:
    """How far a cycle is outside the allowed range (0 inside)."""
    return max(LOW - x, 0, x - HIGH)


def _side(x: int) -> int:
    return -1 if x < LOW else 1 if x > HIGH else 0


# ------------------------------------------------------------------ the rule, boundary by boundary


def test_the_range_comes_from_the_contract_constants() -> None:
    assert (LOW, HIGH) == (30, 300) and MIN_SIGNAL_PHASE_SECONDS == 1
    assert MAX_SIGNAL_PHASE_SECONDS == 300


def test_rule_boundaries() -> None:
    allowed = [
        (100, LOW),  # inside, lower bound
        (100, HIGH),  # inside, upper bound
        (370, 370),  # already too long, unchanged
        (370, 369),  # already too long, shorter
        (370, 301),  # still above the max, not further out
        (370, 100),  # shortened into range
        (20, 20),  # already too short, unchanged
        (20, 25),  # already too short, longer but not further out
        (20, 30),  # into range
    ]
    refused = [
        (100, HIGH + 1),
        (100, LOW - 1),
        (370, 371),  # further out on the high side
        (HIGH, HIGH + 1),
        (20, 19),  # further out on the low side
        (20, 400),  # opposite side
        (370, 10),  # base too long, result too short: the other side
    ]
    for base, cycle in allowed:
        assert cycle_within_rule(Decimal(base), Decimal(cycle)), (base, cycle)
    for base, cycle in refused:
        assert not cycle_within_rule(Decimal(base), Decimal(cycle)), (base, cycle)


# ------------------------------------------------------------------ properties


@given(base=st.integers(1, 2000), cycle=st.integers(1, 2000))
def test_property_cycle_rule_matches_an_independent_oracle(base: int, cycle: int) -> None:
    """For all base and cycle: allowed iff inside, or on the base's side and no farther out."""
    expected = _side(cycle) == 0 or (
        _side(cycle) == _side(base) and _distance(cycle) <= _distance(base)
    )
    assert cycle_within_rule(Decimal(base), Decimal(cycle)) is expected


@given(
    program=st.lists(st.integers(1, MAX_SIGNAL_PHASE_SECONDS), min_size=2, max_size=32),
    edits=st.data(),
)
def test_property_refusal_iff_rule_fails_and_the_suggestion_is_feasible(
    program: list[int], edits: st.DataObject
) -> None:
    """For all programs and edits: ``CYCLE_OUT_OF_RANGE`` iff the rule fails, and the uniform
    value it offers is allowed while the next step outward is not."""
    chosen = edits.draw(
        st.lists(st.integers(0, len(program) - 1), min_size=1, max_size=len(program), unique=True)
    )
    value = edits.draw(st.integers(1, MAX_SIGNAL_PHASE_SECONDS))
    operations = [_set(i, value) for i in chosen]
    base = sum(program)
    cycle = base + sum(value - program[i] for i in chosen)
    found = signal_cycle_rejections(operations, _roads(program))
    assert bool(found) is (not cycle_within_rule(Decimal(base), Decimal(cycle)))
    if not found:
        return
    [rejection] = found
    wire = rejection.to_wire()
    assert wire["code"] == CYCLE_OUT_OF_RANGE and wire["ids"] == [JUNCTION]
    assert (wire["baseCycleSeconds"], wire["cycleSeconds"]) == (base, cycle)
    assert (wire["minCycleSeconds"], wire["maxCycleSeconds"]) == (LOW, HIGH)
    assert wire["editedPhaseCount"] == len(chosen)
    rest = base - sum(program[i] for i in chosen)
    count = len(chosen)

    def allowed_with(uniform: int) -> bool:
        return cycle_within_rule(Decimal(base), Decimal(rest + count * uniform))

    if "maxUniformPhaseSeconds" in wire:
        top = wire["maxUniformPhaseSeconds"]
        assert MIN_SIGNAL_PHASE_SECONDS <= top <= MAX_SIGNAL_PHASE_SECONDS and allowed_with(top)
        assert top == MAX_SIGNAL_PHASE_SECONDS or not allowed_with(top + 1)
    elif "minUniformPhaseSeconds" in wire:
        bottom = wire["minUniformPhaseSeconds"]
        assert MIN_SIGNAL_PHASE_SECONDS <= bottom <= MAX_SIGNAL_PHASE_SECONDS
        assert allowed_with(bottom)
        assert bottom == MIN_SIGNAL_PHASE_SECONDS or not allowed_with(bottom - 1)
    else:  # no feasible whole-second value inside the phase bounds
        edge = MIN_SIGNAL_PHASE_SECONDS if cycle > HIGH else MAX_SIGNAL_PHASE_SECONDS
        assert not allowed_with(edge)


# ------------------------------------------------------------------ through the tool


def _program_api(durations: list[int]) -> Any:
    return helper_api(signal_programs={JUNCTION: durations})


EVIDENCE_PROGRAM: Final = [31, 6] * 10  # the dev conversation: 20 phases, cycle 370 s


def _signal_request(message: str) -> dict[str, Any]:
    base = request(message)
    base["context"] = {**base["context"], "selectedSignalIds": [JUNCTION]}
    return base


def test_the_dev_conversation_is_refused_with_grounded_numbers() -> None:
    """All ten green phases to 300 s at a 370 s junction: refused, numbers quotable, no draft."""
    ops = [{**_set(i, 300)} for i in range(0, 20, 2)]
    for op in ops:
        del op["opId"]
    reply = (
        "It cannot be drafted: the cycle would be 3060 seconds, from 370, and 31 seconds is the "
        "most for those 10 phases."
    )
    result, model, _ = run(
        [propose(ops), text_turn(reply)],
        _signal_request("set green to 300s"),
        api=_program_api(EVIDENCE_PROGRAM),
    )
    assert result.status == 200 and result.category is None, result.body
    assert proposals(result) == [] and result.body["reply"] == reply
    [seen] = tool_results(model)
    [rejection] = seen["rejections"]
    assert rejection == {
        "code": "CYCLE_OUT_OF_RANGE",
        "ids": [JUNCTION],
        "baseCycleSeconds": 370,
        "cycleSeconds": 3060,
        "minCycleSeconds": 30,
        "maxCycleSeconds": 300,
        "editedPhaseCount": 10,
        "maxUniformPhaseSeconds": 31,
    }
    assert "CYCLE_OUT_OF_RANGE" in REJECTION_CODES


def test_only_the_computed_numbers_of_a_cycle_refusal_become_quotable() -> None:
    """A number the model made up is still ungrounded, even in the reply to a cycle refusal."""
    ops = [{k: v for k, v in _set(i, 300).items() if k != "opId"} for i in range(0, 20, 2)]
    invented = "The cycle would be 3060 seconds. Try 77 seconds."
    result, _, _ = run(
        [propose(ops), text_turn(invented), text_turn(invented)],
        _signal_request("set green to 300s"),
        api=_program_api(EVIDENCE_PROGRAM),
    )
    assert result.category == "UNGROUNDED_NUMBER"
    assert result.body["reply"] == UNVERIFIED_NUMBER_REPLIES["en-US"]


def test_a_decrease_at_an_overlong_junction_is_drafted() -> None:
    ops = [{k: v for k, v in _set(i, 26).items() if k != "opId"} for i in (0, 2)]
    result, _, _ = run(
        [propose(ops), text_turn("Drafted: from 31 to 26 seconds, the cycle from 370 to 360.")],
        _signal_request("set the first two green phases to 26s"),
        api=_program_api(EVIDENCE_PROGRAM),
    )
    assert result.status == 200 and result.category is None, result.body
    [draft] = proposals(result)
    assert [c["field"] for c in draft["computedChange"]] == [
        "phaseDurationSeconds",
        "phaseDurationSeconds",
        "cycleSeconds",
    ]
    assert draft["computedChange"][-1]["after"] == 360


def test_a_phase_above_the_phase_maximum_is_invalid() -> None:
    op = {k: v for k, v in _set(0, MAX_SIGNAL_PHASE_SECONDS + 1).items() if k != "opId"}
    result, model, _ = run(
        [propose([op]), text_turn("It could not be drafted.")],
        _signal_request("set green to 301s"),
        role=SCENARIO_ADMIN,
        api=_program_api([31, 6]),
    )
    assert proposals(result) == []
    [rejection] = tool_results(model)[0]["rejections"]
    assert rejection["code"] == "INVALID_OPERATION" and rejection["field"] == "durationSeconds"
