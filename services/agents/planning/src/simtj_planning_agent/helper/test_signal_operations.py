"""``ADD_TRAFFIC_SIGNAL`` / ``REMOVE_TRAFFIC_SIGNAL`` in ``propose_scenario_edit`` (DC-56).

The rules mirror scenario-engine (``validate/targets.ts``, ``validate/signals.ts``): ADD needs a
known junction without a signal, REMOVE one with a signal, a phase edit at a junction the same
draft adds or removes is refused, ADD and REMOVE of one junction are refused, and the signal
cycle check skips removed junctions. SYNTHETIC network; no model is involved.
Properties use the project's default Hypothesis budget (WS-PBT: no ``@settings`` override).
"""

import itertools
from typing import Any, Final

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.helper.proposal import (
    CONFLICTING_OPERATIONS,
    DUPLICATE_TARGET,
    INVALID_OPERATION_TARGET,
    OPERATION_TYPES,
    REJECTION_CODES,
    UNKNOWN_REFERENCE,
    ProposalContext,
    ProposalHolder,
    ProposalRejected,
    compute_changes,
    propose_scenario_edit,
    signal_cycle_rejections,
)
from simtj_planning_agent.tools.roads import Roads, parse_roads

SIGNALIZED: Final = ("sig-1", "sig-2")  # with a program
NO_PHASES: Final = "sig-bare"  # signalized, program not in the data
UNSIGNALIZED: Final = ("plain-1", "plain-2")
UNKNOWN: Final = "ghost-9"
OVER_LONG: Final = "sig-long"  # base cycle 380 s, above the maximum


def _junction(
    junction_id: str, signalized: bool, phases: list[int] | None = None
) -> dict[str, Any]:
    props: dict[str, Any] = {"kind": "junction", "signalized": signalized}
    if phases is not None:
        props["signalPhases"] = [
            {"phaseId": f"phase-{i}", "durationSeconds": d} for i, d in enumerate(phases)
        ]
    return {
        "id": junction_id,
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [-117.0, 32.5]},
        "properties": props,
    }


def _roads() -> Roads:
    features = [_junction(j, True, [30, 30, 30]) for j in SIGNALIZED]
    features.append(_junction(NO_PHASES, True))
    features.append(_junction(OVER_LONG, True, [190, 190]))
    features += [_junction(j, False) for j in UNSIGNALIZED]
    return parse_roads({"networkRevisionId": "net-test", "features": features})


ROADS: Final = _roads()


def _ctx() -> ProposalContext:
    counter = itertools.count(1)

    def random_bytes(n: int) -> bytes:  # deterministic and distinct per call
        return next(counter).to_bytes(n, "big")

    return ProposalContext(
        holder=ProposalHolder(),
        message="change the map",
        user_numbers=frozenset(),
        locale="en-US",
        random_bytes=random_bytes,
    )


def _propose(operations: list[dict[str, Any]]) -> dict[str, Any]:
    result, draft = propose_scenario_edit(
        {"operations": operations, "rationale": "A reason without numbers."},
        roads=ROADS,
        ctx=_ctx(),
        tool_numbers=frozenset(),
        demand_revision_id=lambda: "demand-test",
    )
    return {"result": result, "draft": draft}


def _refusal(operations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    with pytest.raises(ProposalRejected) as caught:
        _propose(operations)
    return list(caught.value.payload["rejections"])


def _add(junction_id: str) -> dict[str, Any]:
    return {"type": "ADD_TRAFFIC_SIGNAL", "junctionId": junction_id}


def _remove(junction_id: str) -> dict[str, Any]:
    return {"type": "REMOVE_TRAFFIC_SIGNAL", "junctionId": junction_id}


def _phase(junction_id: str, seconds: int = 20) -> dict[str, Any]:
    return {
        "type": "SET_SIGNAL_PHASE",
        "junctionId": junction_id,
        "phaseId": "phase-0",
        "durationSeconds": seconds,
    }


# ------------------------------------------------------------------------------- examples
def test_all_seven_operation_types_are_proposable() -> None:
    assert len(OPERATION_TYPES) == 7
    assert {"ADD_TRAFFIC_SIGNAL", "REMOVE_TRAFFIC_SIGNAL"} <= set(OPERATION_TYPES)
    assert {INVALID_OPERATION_TARGET, CONFLICTING_OPERATIONS} <= set(REJECTION_CODES)


def test_add_on_an_unsignalized_junction_is_a_draft_without_computed_change() -> None:
    out = _propose([_add(UNSIGNALIZED[0])])
    [op] = out["draft"].operations
    assert op["type"] == "ADD_TRAFFIC_SIGNAL" and op["junctionId"] == UNSIGNALIZED[0]
    assert out["draft"].computed_change == () and out["result"]["computedChange"] == []
    assert "computedChange" not in out["draft"].action()


def test_remove_on_a_signalized_junction_is_a_draft_even_without_a_program_in_the_data() -> None:
    assert _propose([_remove(SIGNALIZED[0])])["draft"].computed_change == ()
    assert _propose([_remove(NO_PHASES)])["draft"].operations[0]["junctionId"] == NO_PHASES


def test_add_on_a_signalized_junction_is_an_invalid_target() -> None:
    [rejection] = _refusal([_add(SIGNALIZED[0])])
    assert rejection["code"] == INVALID_OPERATION_TARGET
    assert rejection["ids"] == [SIGNALIZED[0]]


def test_remove_on_an_unsignalized_junction_is_an_invalid_target() -> None:
    [rejection] = _refusal([_remove(UNSIGNALIZED[0])])
    assert rejection["code"] == INVALID_OPERATION_TARGET


@pytest.mark.parametrize("make", [_add, _remove])
def test_an_unknown_junction_is_an_unknown_reference(make: Any) -> None:
    [rejection] = _refusal([make(UNKNOWN)])
    assert rejection["code"] == UNKNOWN_REFERENCE and rejection["ids"] == [UNKNOWN]


def test_a_phase_edit_at_a_junction_the_draft_removes_is_refused() -> None:
    rejections = _refusal([_remove(SIGNALIZED[0]), _phase(SIGNALIZED[0])])
    assert [r["code"] for r in rejections] == [CONFLICTING_OPERATIONS]
    assert rejections[0]["ids"] == [SIGNALIZED[0]]


def test_a_phase_edit_at_a_junction_the_draft_adds_is_refused() -> None:
    rejections = _refusal([_add(UNSIGNALIZED[0]), _phase(UNSIGNALIZED[0])])
    assert [r["code"] for r in rejections] == [CONFLICTING_OPERATIONS]


def test_add_and_remove_of_the_same_junction_are_refused() -> None:
    codes = [r["code"] for r in _refusal([_add(SIGNALIZED[0]), _remove(SIGNALIZED[0])])]
    assert codes == [CONFLICTING_OPERATIONS]


def test_the_same_signal_operation_twice_is_a_duplicate_target() -> None:
    [rejection] = _refusal([_add(UNSIGNALIZED[0]), _add(UNSIGNALIZED[0])])
    assert rejection["code"] == DUPLICATE_TARGET


def test_other_junctions_are_unaffected_by_a_signal_operation() -> None:
    out = _propose([_remove(SIGNALIZED[0]), _phase(SIGNALIZED[1], 40), _add(UNSIGNALIZED[0])])
    assert [c.field for c in out["draft"].computed_change] == [
        "phaseDurationSeconds",
        "cycleSeconds",
    ]


def test_the_cycle_check_skips_a_removed_junction() -> None:
    ops = [
        {"opId": "op-aaaaaaaaaaaa", **_phase(OVER_LONG, 300)},
        {"opId": "op-bbbbbbbbbbbb", **_remove(OVER_LONG)},
    ]
    assert signal_cycle_rejections(ops, ROADS) == []
    assert compute_changes(ops, ROADS) == ()
    # Without the removal the same edit is checked: 190 + 300 is above the base of 380.
    assert [r.code for r in signal_cycle_rejections(ops[:1], ROADS)] == ["CYCLE_OUT_OF_RANGE"]


# ------------------------------------------------------------------------------- properties
junctions = st.sampled_from([*SIGNALIZED, NO_PHASES, *UNSIGNALIZED, UNKNOWN])
known = st.sampled_from([*SIGNALIZED, NO_PHASES, *UNSIGNALIZED])


def _is_signalized(junction_id: str) -> bool:
    return junction_id in (*SIGNALIZED, NO_PHASES)


@given(junction_id=known)
def test_property_signal_ops_resolve_exactly_when_the_signal_state_fits(junction_id: str) -> None:
    """Property: ADD is drafted iff the junction has no signal, REMOVE iff it has one;
    the other combination is INVALID_OPERATION_TARGET naming the junction.
    Validates: DC-56 target rules (scenario-engine ``targetStep``)."""
    for op, fits in (
        (_add(junction_id), not _is_signalized(junction_id)),
        (_remove(junction_id), _is_signalized(junction_id)),
    ):
        if fits:
            assert _propose([op])["draft"].computed_change == ()
        else:
            [r] = _refusal([op])
            assert r["code"] == INVALID_OPERATION_TARGET and r["ids"] == [junction_id]


@given(junction_id=junctions, first=st.sampled_from(["ADD", "REMOVE"]), seconds=st.integers(1, 300))
def test_property_a_phase_edit_next_to_a_signal_change_is_refused(
    junction_id: str, first: str, seconds: int
) -> None:
    """Property: SET_SIGNAL_PHASE at a junction the same draft adds or removes is always
    refused with CONFLICTING_OPERATIONS, whatever the junction and the order.
    Validates: DC-56 conflict rule."""
    change = _add(junction_id) if first == "ADD" else _remove(junction_id)
    for ops in ([change, _phase(junction_id, seconds)], [_phase(junction_id, seconds), change]):
        codes = [r["code"] for r in _refusal(ops)]
        assert CONFLICTING_OPERATIONS in codes


@given(junction_id=junctions, add_first=st.booleans())
def test_property_add_and_remove_of_one_junction_are_never_drafted(
    junction_id: str, add_first: bool
) -> None:
    """Property: ADD and REMOVE of one junction never produce a draft.
    Validates: DC-56 conflict rule."""
    ops = [_add(junction_id), _remove(junction_id)]
    codes = [r["code"] for r in _refusal(ops if add_first else ops[::-1])]
    assert codes == [CONFLICTING_OPERATIONS]


@given(
    removed=st.lists(st.sampled_from([*SIGNALIZED, OVER_LONG]), unique=True, min_size=1),
    seconds=st.integers(1, 300),
)
def test_property_the_cycle_check_never_reports_a_removed_junction(
    removed: list[str], seconds: int
) -> None:
    """Property: whatever the phase values, a junction removed in the draft is never in a
    CYCLE_OUT_OF_RANGE rejection and contributes no computed change.
    Validates: option B cycle rule skips removed junctions."""
    ops = [
        {"opId": f"op-{'a' * 11}{chr(97 + i)}", **_phase(j, seconds)} for i, j in enumerate(removed)
    ]
    ops += [{"opId": f"op-{'b' * 11}{chr(97 + i)}", **_remove(j)} for i, j in enumerate(removed)]
    assert signal_cycle_rejections(ops, ROADS) == []
    assert compute_changes(ops, ROADS) == ()


@given(ids=st.lists(known, min_size=1, max_size=6, unique=True))
def test_property_independent_signal_changes_are_drafted_without_numbers(ids: list[str]) -> None:
    """Property: a draft of signal changes that each fit their junction has no computed change,
    so it adds no number to what the reply may quote.
    Validates: HELPER_COMPUTED_CHANGE_FIELDS has no field for add or remove."""
    ops = [_remove(j) if _is_signalized(j) else _add(j) for j in ids]
    out = _propose(ops)
    assert out["draft"].computed_change == ()
