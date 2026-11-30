"""Signal programs (tasks 13.5, 13.6; Property 20)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.patch.direction import affected_junctions, find_twins
from simtj_runner.patch.plain import PlainPhase, PlainTlLogic, parse_xml_elements
from simtj_runner.patch.signals import (
    PROGRAM_ID,
    build_tls_program,
    check_signal_conflicts,
    signal_tl_ids,
    tls_programs_for_ops,
    write_tls_additional,
)
from simtj_runner.testing.plain_builders import (
    direction_op,
    network,
    operations,
    signal_op,
    small_network,
    tl_logic,
)
from simtj_runner.testing.plain_builders import (
    node as signal_node,
)


def _ops(*raw: dict[str, Any]) -> list[Any]:
    return operations(list(raw))


def test_only_the_targeted_phase_changes() -> None:
    base = tl_logic("B", [("40", "GG"), ("5", "yy"), ("35", "rr")])
    program = build_tls_program(base, _ops(signal_op("op-1", "B", "phase-0", 55)))
    assert program.get("programID") == PROGRAM_ID and program.id == "B"
    assert [p.duration for p in program.phases] == ["55", "5", "35"]
    assert program.phases[1] == base.phases[1] and program.phases[2] == base.phases[2]
    assert [p.state for p in program.phases] == ["GG", "yy", "rr"]
    assert program.get("type") == "static" and program.get("offset") == "0"


def test_min_and_max_duration_follow_the_new_duration() -> None:
    phase = PlainPhase(
        "phase", (("duration", "30"), ("state", "GG"), ("minDur", "10"), ("maxDur", "60"))
    )
    base = PlainTlLogic(
        "tlLogic", (("id", "B"), ("type", "actuated"), ("programID", "0")), (phase,)
    )
    program = build_tls_program(base, _ops(signal_op("op-1", "B", "phase-0", 20)))
    only = program.phases[0]
    assert (only.get("duration"), only.get("minDur"), only.get("maxDur")) == ("20", "20", "20")


def test_the_program_keeps_the_tls_id_when_it_differs_from_the_junction_id() -> None:
    """Production run-01m8pmmnda2r88bgzypzsb3n4n: an additional ``tlLogic`` named after the
    junction instead of its ``tl`` made SUMO exit with "No initial signal plan loaded for tls"
    (SL-16)."""
    base = tl_logic("cluster_1", [("40", "GG"), ("5", "yy")])
    program = build_tls_program(base, _ops(signal_op("op-1", "J1", "phase-1", 9)))
    assert program.id == "cluster_1" and base.id == "cluster_1"
    assert program.get("programID") == PROGRAM_ID


@pytest.mark.parametrize(
    "phase_id",
    [
        "phase-3",  # out of range for three phases
        "phase-01",
        "phase-00",
        "phase-",
        "phase-x",
        "phase--1",
        "phase-1.0",
        "phase-١",  # non-ASCII digit
        "Phase-0",
        "phase_0",
        " phase-0",
        "phase-0 ",
        "0",  # the retired bare decimal (SL-11)
        "1",
        "-1",
        "",
    ],
)
def test_an_unknown_phase_is_rejected_naming_the_operation(phase_id: str) -> None:
    base = tl_logic("B", [("40", "GG"), ("5", "yy"), ("35", "rr")])
    op = SimpleNamespace(op_id="op-4", junction_id="B", phase_id=phase_id, duration_seconds=10)
    with pytest.raises(RunnerFailure) as raised:
        build_tls_program(base, [op])
    assert raised.value.detail_code == "SIGNAL_TARGET_UNKNOWN"
    assert raised.value.exit_code is RunnerExit.VALIDATION_FAILED
    assert raised.value.op_id == "op-4"


def test_phase_18_is_accepted_in_a_long_program() -> None:
    base = tl_logic("B", [("10", "G")] * 19)
    program = build_tls_program(base, _ops(signal_op("op-1", "B", "phase-18", 77)))
    assert [p.duration for p in program.phases] == ["10"] * 18 + ["77"]


def test_a_phase_named_twice_is_rejected() -> None:
    base = tl_logic("B", [("40", "GG"), ("5", "yy")])
    # Direct ops: a parsed PatchSet already rejects duplicate targets, this exercises RF-02.
    ops = [
        SimpleNamespace(op_id="op-1", junction_id="B", phase_id="phase-1", duration_seconds=9),
        SimpleNamespace(op_id="op-2", junction_id="B", phase_id="phase-1", duration_seconds=12),
    ]
    with pytest.raises(RunnerFailure) as raised:
        build_tls_program(base, ops)
    assert raised.value.detail_code == "SIGNAL_TARGET_UNKNOWN"
    assert raised.value.op_id == "op-2"


def test_phase_n_retimes_exactly_phase_n_of_a_geoprep_shaped_program() -> None:
    """geoprep (``artifacts._signal_phases``) names the phases of a joined cluster's program
    ``phase-<i>`` with ``i`` the zero-based index in the program, counting zero-duration
    phases. The cluster tlLogic is found through the junction's ``tl`` attribute (SL-11)."""
    base = tl_logic(
        "cluster_1", [("31", "GGrr"), ("0", "yyrr"), ("6", "rrGG"), ("3", "rryy"), ("20", "rrrr")]
    )
    node = signal_node("J1", 0, 0, "traffic_light", tl="cluster_1")
    net = network([node], [], tl_logics=[base])
    programs = tls_programs_for_ops(net, _ops(signal_op("op-1", "J1", "phase-3", 8)))
    assert [p.id for p in programs] == ["cluster_1"]
    assert [p.duration for p in programs[0].phases] == ["31", "0", "6", "8", "20"]
    assert [p.state for p in programs[0].phases] == [p.state for p in base.phases]


def test_a_signal_operation_on_a_regenerated_junction_is_a_conflict() -> None:
    net = small_network()
    direction = _ops(direction_op("op-1", "e1", "ONE_WAY_FORWARD"))
    regenerated = affected_junctions(net, direction, find_twins(net))
    with pytest.raises(RunnerFailure) as raised:
        tls_programs_for_ops(net, _ops(signal_op("op-2", "B", "phase-0", 30)), regenerated)
    failure = raised.value
    assert failure.detail_code == "SIGNAL_CONFLICT" and failure.code == "CONFLICTING_OPERATIONS"
    assert "op-2" in failure.message and "op-1" in failure.message
    check_signal_conflicts(_ops(signal_op("op-2", "B", "phase-0", 30)), {})  # no conflict alone


def test_programs_for_ops_are_sorted_and_written_canonically() -> None:
    net = small_network()
    programs = tls_programs_for_ops(net, _ops(signal_op("op-1", "B", "phase-2", 60)))
    assert [p.id for p in programs] == ["B"]
    data = write_tls_additional(programs)
    assert data.startswith(b'<?xml version="1.0" encoding="UTF-8"?>\n<additional>\n')
    root = parse_xml_elements(data)
    assert root[0].get("programID") == "simtj"
    assert write_tls_additional(programs) == data  # deterministic


def test_a_junction_without_a_program_is_rejected() -> None:
    with pytest.raises(RunnerFailure) as raised:
        tls_programs_for_ops(small_network(), _ops(signal_op("op-1", "C", "phase-0", 30)))
    assert raised.value.detail_code == "SIGNAL_TARGET_UNKNOWN"


_STATE = st.text(st.sampled_from("GgrRyYuo"), min_size=1, max_size=12)


@st.composite
def _programs(draw: st.DrawFn) -> tuple[PlainTlLogic, dict[int, int], bool]:
    count = draw(st.integers(1, 8))
    with_limits = draw(st.booleans())
    phases = []
    for _ in range(count):
        attrs = [("duration", str(draw(st.integers(1, 90)))), ("state", draw(_STATE))]
        if with_limits:
            attrs += [("minDur", "5"), ("maxDur", "80")]
        phases.append(PlainPhase("phase", tuple(attrs)))
    base = PlainTlLogic(
        "tlLogic",
        (("id", "J"), ("type", "static"), ("programID", "0"), ("offset", "0")),
        tuple(phases),
    )
    targets = draw(st.dictionaries(st.integers(0, count - 1), st.integers(1, 300), max_size=count))
    return base, targets, with_limits


@given(case=_programs())
def test_property_20_a_signal_operation_changes_only_its_phase(
    case: tuple[PlainTlLogic, dict[int, int], bool],
) -> None:
    """Feature: simulation-lifecycle, Property 20: A signal operation changes only its phase

    Validates: Requirements 3.2
    """
    base, targets, with_limits = case
    if not targets:
        with pytest.raises(ValueError, match="no signal operations"):
            build_tls_program(base, [])
        return
    ops = _ops(
        *(
            signal_op(f"op-{i}", "J", f"phase-{index}", seconds)
            for i, (index, seconds) in enumerate(targets.items())
        )
    )
    program = build_tls_program(base, ops)
    assert len(program.phases) == len(base.phases)
    for index, (new, old) in enumerate(zip(program.phases, base.phases, strict=True)):
        assert new.state == old.state  # state strings are never touched
        if index in targets:
            assert new.duration == str(targets[index])
            if with_limits:
                assert new.get("minDur") == new.get("maxDur") == str(targets[index])
        else:
            assert new == old  # byte for byte
    assert program.get("programID") == PROGRAM_ID
    assert base.get("programID") == "0"  # the base program is not edited


def test_with_several_programs_the_lowest_program_id_in_sorted_order_is_used() -> None:
    """geoprep reads ``sorted(programs)[0]``; the runner must retime the same program."""
    other = tl_logic("J1", [("10", "GG"), ("10", "rr")], program_id="b")
    first = tl_logic("J1", [("31", "GG"), ("0", "yy"), ("6", "rr")], program_id="0")
    middle = tl_logic("J1", [("1", "G")], program_id="a")
    net = network([signal_node("J1", 0, 0, "traffic_light")], [], tl_logics=[other, first, middle])
    programs = tls_programs_for_ops(net, _ops(signal_op("op-1", "J1", "phase-2", 8)))
    assert [p.duration for p in programs[0].phases] == ["31", "0", "8"]


def test_junctions_of_one_joined_signal_share_one_program() -> None:
    """Two junctions with the same ``tl`` give one program, not two with the same ID (SL-16)."""
    base = tl_logic("cluster_1", [("31", "GGrr"), ("6", "yyrr"), ("20", "rrGG"), ("6", "rryy")])
    net = network(
        [
            signal_node("J1", 0, 0, "traffic_light", tl="cluster_1"),
            signal_node("J2", 5, 0, "traffic_light", tl="cluster_1"),
        ],
        [],
        tl_logics=[base],
    )
    programs = tls_programs_for_ops(
        net, _ops(signal_op("op-1", "J1", "phase-0", 40), signal_op("op-2", "J2", "phase-2", 25))
    )
    assert [p.id for p in programs] == ["cluster_1"]
    assert [p.duration for p in programs[0].phases] == ["40", "6", "25", "6"]
    assert signal_tl_ids(net, ["J1", "J2", "J3"]) == {
        "J1": "cluster_1",
        "J2": "cluster_1",
        "J3": "J3",
    }
    clash = _ops(signal_op("op-1", "J1", "phase-0", 40), signal_op("op-2", "J2", "phase-0", 25))
    with pytest.raises(RunnerFailure) as raised:
        tls_programs_for_ops(net, clash)
    assert raised.value.detail_code == "SIGNAL_TARGET_UNKNOWN" and raised.value.op_id == "op-2"
