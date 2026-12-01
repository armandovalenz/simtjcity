"""ADD_TRAFFIC_SIGNAL / REMOVE_TRAFFIC_SIGNAL on plain XML, conflicts and the fail-closed rule
(SL-12 to SL-15). Pure unit tests: no SUMO binary is run here."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.patch.applier import IMPLEMENTED_OP_TYPES, apply_patch_set
from simtj_runner.patch.plain import PlainNetwork
from simtj_runner.patch.traffic_signals import (
    apply_signal_topology_ops,
    check_phase_conflicts,
    signal_state_problems,
)
from simtj_runner.testing.plain_builders import (
    connection,
    direction_op,
    edge,
    network,
    node,
    operations,
    signal_op,
    signal_topology_op,
    small_network,
    tl_connection,
    tl_logic,
)

# The seven contract operation types (DC-54, DC-56). Transcribed like the contracts package does
# (``test_fixture_coverage.py``) because the generated Python constants do not export them; the
# test below also checks the transcription against the contract's own discriminated union.
OPERATION_TYPES = (
    "REVERSE_DIRECTION",
    "SET_EDGE_DIRECTION",
    "SET_SIGNAL_PHASE",
    "UPSERT_TRANSIT_ROUTE",
    "REMOVE_TRANSIT_ROUTE",
    "ADD_TRAFFIC_SIGNAL",
    "REMOVE_TRAFFIC_SIGNAL",
)


def _ops(*raw: dict[str, Any]) -> list[Any]:
    return operations(list(raw))


def _failure(call: Any) -> RunnerFailure:
    with pytest.raises(RunnerFailure) as caught:
        call()
    return caught.value


def _node_type(net: PlainNetwork, node_id: str) -> str | None:
    return net.node_by_id()[node_id].get("type")


# --- fail closed (SL-12) -----------------------------------------------------------------
def test_the_transcribed_operation_types_equal_the_contract_union() -> None:
    from typing import get_args

    from simtj_contracts import PatchSet

    names: set[str] = set()

    def walk(tp: Any) -> None:
        fields = getattr(tp, "model_fields", None)
        if fields is not None and "type" in fields:
            names.update(get_args(fields["type"].annotation))
            return
        for inner in get_args(tp):
            walk(inner)

    walk(PatchSet.model_fields["operations"].annotation)
    assert names == set(OPERATION_TYPES)


@pytest.mark.parametrize("op_type", OPERATION_TYPES)
def test_every_contract_operation_type_is_implemented_or_rejected_never_ignored(
    op_type: str, tmp_path: Path
) -> None:
    """A type missing from ``IMPLEMENTED_OP_TYPES`` exits 3 ``OPERATION_UNSUPPORTED`` naming the
    ``opId``; a type in it never does. A future contract type fails here until it is handled."""
    unsupported = op_type not in IMPLEMENTED_OP_TYPES
    op = SimpleNamespaceOp(op_type)

    def call() -> None:
        apply_patch_set(
            run_id="run-t",
            scenario_version_id="v000001",
            network_revision_id="net-t",
            operations=[op],
            base_net_bytes=b"",
            projection="",
            roads={},
            base_routes=[],
            duration_seconds=60,
            workdir=tmp_path,
            netconvert=_raises_marker,
        )

    if unsupported:
        failure = _failure(call)
        assert failure.exit_code is RunnerExit.VALIDATION_FAILED
        assert failure.detail_code == "OPERATION_UNSUPPORTED" and failure.op_id == "op-1"
    else:
        # Implemented types get past the type gate (they fail later, on the empty network).
        with pytest.raises(Exception) as caught:  # noqa: PT011 - any failure but the gate
            call()
        assert getattr(caught.value, "detail_code", "") != "OPERATION_UNSUPPORTED"


def test_every_contract_type_is_implemented() -> None:
    assert set(OPERATION_TYPES) == IMPLEMENTED_OP_TYPES


def test_an_unknown_operation_type_exits_3_before_any_netconvert_call(tmp_path: Path) -> None:
    failure = _failure(
        lambda: apply_patch_set(
            run_id="run-t",
            scenario_version_id="v000001",
            network_revision_id="net-t",
            operations=[SimpleNamespaceOp("MOVE_TRAFFIC_SIGNAL")],
            base_net_bytes=b"",
            projection="",
            roads={},
            base_routes=[],
            duration_seconds=60,
            workdir=tmp_path,
            netconvert=_raises_marker,
        )
    )
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert failure.detail_code == "OPERATION_UNSUPPORTED"
    assert "op-1" in failure.message


class SimpleNamespaceOp:
    def __init__(self, op_type: str) -> None:
        self.type = op_type
        self.op_id = "op-1"
        self.junction_id = "J"


class _Marker(Exception):  # noqa: N818
    pass


def _raises_marker(_args: Any) -> None:
    raise _Marker


# --- ADD ---------------------------------------------------------------------------------
def test_add_sets_the_node_to_traffic_light_and_leaves_everything_else() -> None:
    plain = small_network()
    result = apply_signal_topology_ops(plain, _ops(signal_topology_op("op-1", "C", add=True)))
    assert _node_type(result.plain, "C") == "traffic_light"
    assert result.plain.edges == plain.edges and result.plain.connections == plain.connections
    assert result.plain.tl_logics == plain.tl_logics  # no program: netconvert generates it
    assert result.added == {"C"} and result.removed == frozenset()
    assert [(c.kind, c.id, c.change, c.op_ids) for c in result.changes] == [
        ("TLS_PROGRAM", "C", "ADDED", ("op-1",))
    ]


def test_add_on_a_signalized_junction_exits_3_naming_the_operation() -> None:
    failure = _failure(
        lambda: apply_signal_topology_ops(
            small_network(), _ops(signal_topology_op("op-1", "B", add=True))
        )
    )
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert (failure.detail_code, failure.code, failure.op_id) == (
        "SIGNAL_TARGET_INVALID",
        "UNKNOWN_REFERENCE",
        "op-1",
    )


def test_an_unknown_junction_exits_3() -> None:
    failure = _failure(
        lambda: apply_signal_topology_ops(
            small_network(), _ops(signal_topology_op("op-2", "nope", add=True))
        )
    )
    assert failure.detail_code == "SIGNAL_TARGET_INVALID" and failure.op_id == "op-2"


# --- REMOVE ------------------------------------------------------------------------------
def test_remove_drops_the_program_the_tl_connections_and_the_signal_attributes() -> None:
    result = apply_signal_topology_ops(
        small_network(), _ops(signal_topology_op("op-1", "B", add=False))
    )
    assert result.plain.node_by_id()["B"].get("type") is None  # netconvert infers it
    assert result.plain.node_by_id()["B"].tl_id is None
    assert result.plain.tl_logics == () and result.plain.tl_connections == ()
    assert result.removed == {"B"}
    assert [(c.kind, c.id, c.change) for c in result.changes] == [("TLS_PROGRAM", "B", "REMOVED")]
    assert result.plain.crossings == small_network().crossings  # crossings are not signal data


def test_remove_strips_tl_attributes_from_connections_of_the_program() -> None:
    plain = network(
        nodes=[node("A", 0, 0), node("B", 100, 0, "traffic_light"), node("C", 200, 0)],
        edges=[edge("e1", "A", "B"), edge("e2", "B", "C")],
        connections=[
            replace(
                connection("e1", "e2"),
                attrs=(*connection("e1", "e2").attrs, ("tl", "B"), ("linkIndex", "0")),
            )
        ],
        tl_logics=[tl_logic("B", [("40", "G")])],
        tl_connections=[tl_connection("e1", "e2", "B", 0)],
    )
    result = apply_signal_topology_ops(plain, _ops(signal_topology_op("op-1", "B", add=False)))
    assert result.plain.connections[0].get("tl") is None
    assert result.plain.connections[0].get("linkIndex") is None


def test_remove_on_an_unsignalized_junction_exits_3() -> None:
    failure = _failure(
        lambda: apply_signal_topology_ops(
            small_network(), _ops(signal_topology_op("op-1", "A", add=False))
        )
    )
    assert failure.detail_code == "SIGNAL_TARGET_INVALID" and failure.op_id == "op-1"


def _joined(tl_id: str = "joined_B1_B2", members: tuple[str, ...] = ("B1", "B2")) -> PlainNetwork:
    """``A -> B1`` and ``B2 -> C``: each member controls one link of the shared program."""
    nodes = [node("A", 0, 0), node("C", 300, 0)]
    nodes += [node(m, 100 + 20 * i, 0, "traffic_light", tl=tl_id) for i, m in enumerate(members)]
    edges = [edge(f"in{i}", "A", m) for i, m in enumerate(members)]
    edges += [edge(f"out{i}", m, "C") for i, m in enumerate(members)]

    def linked(i: int) -> Any:
        return tl_connection(f"in{i}", f"out{i}", tl_id, i)

    return network(
        nodes=nodes,
        edges=edges,
        connections=[linked(i) for i in range(len(members))],
        tl_logics=[tl_logic(tl_id, [("40", "G" * len(members)), ("5", "y" * len(members))])],
        tl_connections=[linked(i) for i in range(len(members))],
    )


def test_remove_on_a_joined_signal_member_regenerates_the_program_of_the_rest() -> None:
    """SL-14: the removed member loses its signal; the shared program and its link indices are
    dropped so netconvert regenerates one for the members that remain, under the same TLS ID."""
    base = _joined()
    result = apply_signal_topology_ops(base, _ops(signal_topology_op("op-1", "B2", add=False)))
    nodes = result.plain.node_by_id()
    assert nodes["B2"].tl_id is None and nodes["B2"].get("type") is None
    assert nodes["B1"] == base.node_by_id()["B1"]  # still traffic_light with the same tl ID
    assert result.plain.tl_logics == () and result.plain.tl_connections == ()
    by_edge = {c.from_edge: c for c in result.plain.connections}
    assert by_edge["in1"].get("tl") is None and by_edge["in1"].get("linkIndex") is None
    assert by_edge["in0"].get("tl") == "joined_B1_B2" and by_edge["in0"].get("linkIndex") is None
    assert result.removed == {"B2"} and result.regenerated == {"joined_B1_B2": {"B1"}}
    assert [(c.kind, c.id, c.change, c.op_ids) for c in result.changes] == [
        ("TLS_PROGRAM", "B2", "REMOVED", ("op-1",)),
        ("TLS_PROGRAM", "joined_B1_B2", "REGENERATED", ("op-1",)),
    ]


def test_removing_every_member_of_a_joined_signal_reports_one_removed_program() -> None:
    result = apply_signal_topology_ops(
        _joined(),
        _ops(
            signal_topology_op("op-1", "B1", add=False), signal_topology_op("op-2", "B2", add=False)
        ),
    )
    assert result.regenerated == {} and result.plain.tl_logics == ()
    assert all(c.get("tl") is None for c in result.plain.connections)
    assert [(c.id, c.change, c.op_ids) for c in result.changes] == [
        ("joined_B1_B2", "REMOVED", ("op-1",)),
        ("joined_B1_B2", "REMOVED", ("op-2",)),
    ]


def test_removing_the_node_that_names_the_tls_keeps_the_tls_id_for_the_rest() -> None:
    """The removed node's own ID is the TLS ID the others reference through ``tl``."""
    base = _joined(tl_id="B1")
    result = apply_signal_topology_ops(base, _ops(signal_topology_op("op-1", "B1", add=False)))
    assert result.plain.node_by_id()["B2"].tl_id == "B1" and result.plain.tl_logics == ()
    assert result.regenerated == {"B1": {"B2"}}


def test_set_signal_phase_on_a_remaining_member_names_both_operations() -> None:
    base = _joined()
    ops = _ops(signal_topology_op("op-1", "B2", add=False), signal_op("op-2", "B1", "phase-0", 20))
    failure = _failure(lambda: check_phase_conflicts(ops[:1], ops[1:], base))
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert (failure.detail_code, failure.code) == ("SIGNAL_CONFLICT", "CONFLICTING_OPERATIONS")
    assert failure.op_id == "op-2" and "op-1" in failure.message and "B1" in failure.message


def test_set_signal_phase_on_another_signal_is_not_a_cluster_conflict() -> None:
    base = _joined()
    other = replace(base, nodes=(*base.nodes, node("Z", 900, 0, "traffic_light")))
    ops = _ops(signal_topology_op("op-1", "B2", add=False), signal_op("op-2", "Z", "phase-0", 20))
    check_phase_conflicts(ops[:1], ops[1:], other)


def test_the_regenerated_members_must_stay_signalized_with_their_program() -> None:
    regenerated = {"T": frozenset({"B1"})}
    removed = frozenset({"B2"})
    ok = signal_state_problems(
        frozenset({"B1"}), frozenset({"T"}), frozenset(), removed, regenerated
    )
    assert not ok
    assert signal_state_problems(
        frozenset(), frozenset({"T"}), frozenset(), removed, regenerated
    ) == {"B1": "REGENERATE"}
    assert signal_state_problems(
        frozenset({"B1"}), frozenset(), frozenset(), removed, regenerated
    ) == {"B1": "REGENERATE"}
    assert signal_state_problems(
        frozenset({"B1", "B2"}), frozenset({"T"}), frozenset(), removed, regenerated
    ) == {"B2": "REMOVE"}
    # A removed junction whose ID is the TLS ID is fine while the program lives on.
    assert not signal_state_problems(
        frozenset({"B2"}),
        frozenset({"B1"}),
        frozenset(),
        frozenset({"B1"}),
        {"B1": frozenset({"B2"})},
    )


# --- conflicts ---------------------------------------------------------------------------
def test_set_signal_phase_on_a_removed_junction_names_both_operations() -> None:
    ops = _ops(signal_topology_op("op-1", "B", add=False), signal_op("op-2", "B", "phase-0", 20))
    failure = _failure(lambda: check_phase_conflicts(ops[:1], ops[1:]))
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert (failure.detail_code, failure.code) == ("SIGNAL_CONFLICT", "CONFLICTING_OPERATIONS")
    assert failure.op_id == "op-2" and "op-1" in failure.message


def test_set_signal_phase_on_an_added_junction_is_not_a_conflict() -> None:
    ops = _ops(signal_topology_op("op-1", "C", add=True), signal_op("op-2", "C", "phase-0", 20))
    check_phase_conflicts(ops[:1], ops[1:])


def test_two_topology_operations_on_one_junction_conflict() -> None:
    failure = _failure(
        lambda: apply_signal_topology_ops(
            small_network(),
            [
                SimpleNamespace(type="ADD_TRAFFIC_SIGNAL", op_id="op-1", junction_id="C"),
                SimpleNamespace(type="REMOVE_TRAFFIC_SIGNAL", op_id="op-2", junction_id="C"),
            ],
        )
    )
    assert failure.detail_code == "SIGNAL_CONFLICT" and failure.code == "CONFLICTING_OPERATIONS"


def test_add_beside_a_direction_operation_is_independent() -> None:
    """A direction change elsewhere does not touch the signal edit (SL-13)."""
    ops = _ops(direction_op("op-1", "e3"), signal_topology_op("op-2", "A", add=True))
    assert ops[0].type == "REVERSE_DIRECTION"
    result = apply_signal_topology_ops(small_network(), ops[1:])
    assert _node_type(result.plain, "A") == "traffic_light"


# --- rebuilt-network check ---------------------------------------------------------------
def test_signal_state_problems_name_the_mismatching_junctions() -> None:
    ok = signal_state_problems(frozenset({"C"}), frozenset({"C"}), frozenset({"C"}), frozenset())
    assert not ok
    assert signal_state_problems(frozenset({"C"}), frozenset(), frozenset({"C"}), frozenset()) == {
        "C": "ADD"
    }
    assert signal_state_problems(frozenset(), frozenset({"B"}), frozenset(), frozenset({"B"})) == {
        "B": "REMOVE"
    }


# --- Property: ADD and REMOVE flip exactly the signal state of their junctions -----------
@st.composite
def _signal_cases(draw: st.DrawFn) -> tuple[PlainNetwork, list[str], list[str]]:
    count = draw(st.integers(min_value=2, max_value=8))
    flags = [draw(st.booleans()) for _ in range(count)]
    nodes = [
        node(f"N{i}", 100 * i, 0, "traffic_light" if signalized else "priority")
        for i, signalized in enumerate(flags)
    ]
    logics = [tl_logic(f"N{i}", [("30", "G")]) for i, signalized in enumerate(flags) if signalized]
    chosen = draw(st.lists(st.integers(0, count - 1), unique=True, max_size=count))
    adds = [f"N{i}" for i in chosen if not flags[i]]
    removes = [f"N{i}" for i in chosen if flags[i]]
    plain = network(nodes, [edge("e", "N0", "N1")], tl_logics=logics)
    return plain, adds, removes


@given(_signal_cases())
def test_property_add_and_remove_flip_exactly_the_named_junctions(
    case: tuple[PlainNetwork, list[str], list[str]],
) -> None:
    """Property: after ADD/REMOVE, a named junction is signalized exactly when it was ADDed, an
    unnamed junction keeps its state and program, and edges are never touched.
    Validates: SL-13."""
    plain, adds, removes = case
    ops = [signal_topology_op(f"op-a{i}", j, add=True) for i, j in enumerate(adds)] + [
        signal_topology_op(f"op-r{i}", j, add=False) for i, j in enumerate(removes)
    ]
    result = apply_signal_topology_ops(plain, _ops(*ops))
    after = result.plain
    assert after.edges == plain.edges
    for base_node in plain.nodes:
        now = after.node_by_id()[base_node.id]
        if base_node.id in adds:
            assert now.tl_id == base_node.id and now.get("type") == "traffic_light"
        elif base_node.id in removes:
            assert now.tl_id is None
        else:
            assert now == base_node
    kept = {t.id for t in after.tl_logics}
    assert kept == {t.id for t in plain.tl_logics} - set(removes)
    assert {c.id for c in result.changes} == set(adds) | set(removes)


@given(st.integers(2, 6), st.data())
def test_property_removing_joined_members_leaves_a_consistent_cluster(
    count: int, data: st.DataObject
) -> None:
    """Property: after removing any subset of a joined signal's members, no program or link
    index of that signal survives; members that remain keep their node and ``tl`` ID untouched;
    removed members carry no signal attribute; ``regenerated`` lists exactly the remaining ones.
    Validates: SL-14."""
    members = tuple(f"B{i}" for i in range(count))
    chosen = data.draw(st.lists(st.sampled_from(members), min_size=1, unique=True))
    base = _joined(members=members)
    ops = [signal_topology_op(f"op-{i}", m, add=False) for i, m in enumerate(chosen)]
    result = apply_signal_topology_ops(base, _ops(*ops))
    kept = [m for m in members if m not in chosen]
    assert result.plain.tl_logics == () and result.plain.tl_connections == ()
    assert all(c.get("linkIndex") is None for c in result.plain.connections)
    for m in kept:
        assert result.plain.node_by_id()[m] == base.node_by_id()[m]
    for m in chosen:
        assert result.plain.node_by_id()[m].tl_id is None
    assert dict(result.regenerated) == ({"joined_B1_B2": frozenset(kept)} if kept else {})
    assert result.removed == frozenset(chosen)
