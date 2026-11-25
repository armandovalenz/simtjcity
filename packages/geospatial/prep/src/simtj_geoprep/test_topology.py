"""Unit tests for the Topology_Validator gates (task 6.4). Validates: Requirements 9.2 to 9.8."""

from dataclasses import replace

from simtj_geoprep.net_model import (
    NetConnection,
    NetEdge,
    NetJunction,
    NetLane,
    NetModel,
    NetPhase,
    NetTlsProgram,
)
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.topology import MAX_REPORTED_IDS, GateFailure, run_gates

SETTINGS = ConversionSettings()


def _edge(
    i: str, *, allow: frozenset[str] = frozenset({"passenger"}), area: bool = True, fn: str = ""
) -> NetEdge:
    return NetEdge(i, fn, (NetLane(f"{i}_0", allow),), area)


def _conn(a: str, b: str, j: str = "j") -> NetConnection:
    return NetConnection(j, a, b, f"{a}_0", f"{b}_0")


def _base() -> NetModel:
    """Three edges in a directed ring, one signalized junction with a valid program."""
    return NetModel(
        edges=(_edge("a"), _edge("b"), _edge("c")),
        connections=(_conn("a", "b"), _conn("b", "c"), _conn("c", "a")),
        junctions=(NetJunction("j", "t", 2),),
        tls_programs=(NetTlsProgram("t", "0", (NetPhase(20.0, "GG"), NetPhase(5.0, "yy"))),),
    )


def test_strongly_connected_resolved_model_passes() -> None:
    assert run_gates(_base(), SETTINGS) == []


def test_unreachable_region_reports_island_edges() -> None:  # 9.2, 9.3
    net = _base()
    net = replace(
        net,
        edges=net.edges + (_edge("x"), _edge("y")),
        connections=net.connections + (_conn("x", "y"), _conn("y", "x")),
    )
    assert run_gates(net, SETTINGS) == [GateFailure("UNREACHABLE_REGION", ("x", "y"), 2)]


def test_unreachable_share_threshold_tolerates_small_island() -> None:  # 9.3
    net = _base()
    net = replace(
        net,
        edges=net.edges + (_edge("x"),),
        connections=net.connections + (_conn("x", "x"),),
    )
    assert run_gates(net, SETTINGS) == [GateFailure("UNREACHABLE_REGION", ("x",), 1)]
    assert run_gates(net, replace(SETTINGS, max_unreachable_edge_share=0.25)) == []


def test_unreachable_ignores_edges_outside_study_area() -> None:  # 9.3
    net = _base()
    net = replace(
        net,
        edges=net.edges + (_edge("x", area=False),),
        connections=net.connections + (_conn("x", "x"),),
    )
    assert run_gates(net, SETTINGS) == []


def test_unreachable_ignores_non_passenger_edges() -> None:  # 9.2, GP-14
    net = _base()
    net = replace(
        net,
        edges=net.edges + (_edge("bus", allow=frozenset({"bus"})),),
        connections=net.connections + (_conn("bus", "bus"),),
    )
    assert run_gates(net, SETTINGS) == []


def test_orphan_edge_reports_edge_without_connections() -> None:  # 9.4
    net = replace(_base(), edges=_base().edges + (_edge("z", area=False),))
    assert run_gates(net, SETTINGS) == [GateFailure("ORPHAN_EDGE", ("z",), 1)]


def test_internal_edges_are_not_orphans() -> None:  # 9.4
    net = replace(_base(), edges=_base().edges + (_edge(":j_0", fn="internal"),))
    assert run_gates(net, SETTINGS) == []


def test_lane_discontinuity_reports_junction_of_bad_connection() -> None:  # 9.5
    net = _base()
    bad = NetConnection("jbad", "a", "b", "a_0", "b_9")
    net = replace(net, connections=net.connections + (bad,))
    assert run_gates(net, SETTINGS) == [GateFailure("LANE_DISCONTINUITY", ("jbad",), 1)]


def test_lane_discontinuity_counts_each_junction_once() -> None:  # 9.5
    net = _base()
    bad = (
        NetConnection("jbad", "a", "b", "a_0", "b_9"),
        NetConnection("jbad", "a", "b", "a_7", "b_0"),
    )
    net = replace(net, connections=net.connections + bad)
    assert run_gates(net, SETTINGS) == [GateFailure("LANE_DISCONTINUITY", ("jbad",), 1)]


def test_signal_missing_program() -> None:  # 9.6
    net = replace(_base(), tls_programs=())
    assert run_gates(net, SETTINGS) == [GateFailure("SIGNAL_UNRESOLVED", ("j",), 1)]


def test_signal_wrong_state_length() -> None:  # 9.6
    net = replace(_base(), tls_programs=(NetTlsProgram("t", "0", (NetPhase(20.0, "G"),)),))
    assert run_gates(net, SETTINGS) == [GateFailure("SIGNAL_UNRESOLVED", ("j",), 1)]


def test_signal_zero_total_duration() -> None:  # 9.6
    net = replace(_base(), tls_programs=(NetTlsProgram("t", "0", (NetPhase(0.0, "GG"),)),))
    assert run_gates(net, SETTINGS) == [GateFailure("SIGNAL_UNRESOLVED", ("j",), 1)]


def test_junction_without_signal_needs_no_program() -> None:  # 9.6
    net = replace(_base(), junctions=(NetJunction("j", None, 0),), tls_programs=())
    assert run_gates(net, SETTINGS) == []


def test_two_defects_give_two_failures_in_one_call() -> None:  # 9.8
    net = _base()
    net = replace(
        net,
        edges=net.edges + (_edge("z", area=False),),
        tls_programs=(),
    )
    assert run_gates(net, SETTINGS) == [
        GateFailure("ORPHAN_EDGE", ("z",), 1),
        GateFailure("SIGNAL_UNRESOLVED", ("j",), 1),
    ]


def test_all_four_gates_run_every_time_in_fixed_order() -> None:  # 9.8
    net = _base()
    net = replace(
        net,
        edges=net.edges + (_edge("x"), _edge("z", area=False)),
        connections=net.connections
        + (_conn("x", "x"), NetConnection("jbad", "a", "b", "a_0", "nope")),
        tls_programs=(),
    )
    assert [f.reason for f in run_gates(net, SETTINGS)] == [
        "UNREACHABLE_REGION",
        "ORPHAN_EDGE",
        "LANE_DISCONTINUITY",
        "SIGNAL_UNRESOLVED",
    ]


def test_ids_capped_at_16_sorted_with_full_count() -> None:  # 9.8
    net = _base()
    orphans = tuple(_edge(f"o{i:03d}", area=False) for i in reversed(range(75)))
    net = replace(net, edges=net.edges + orphans)
    [failure] = run_gates(net, SETTINGS)
    assert failure.reason == "ORPHAN_EDGE"
    assert failure.ids == tuple(f"o{i:03d}" for i in range(MAX_REPORTED_IDS))
    assert failure.count == 75


def test_orphan_edge_ignores_non_drivable_edges_outside_the_study_area() -> None:  # 9.4
    net = _base()
    footway = _edge("walk", allow=frozenset({"pedestrian"}), area=False)
    net = replace(net, edges=net.edges + (footway,))
    assert run_gates(net, SETTINGS) == []


def test_orphan_edge_still_fails_for_drivable_or_in_study_edges() -> None:  # 9.4
    base = _base()
    drivable = replace(base, edges=base.edges + (_edge("far", area=False),))
    assert [f.reason for f in run_gates(drivable, SETTINGS)] == ["ORPHAN_EDGE"]
    in_study = replace(
        base, edges=base.edges + (_edge("walk", allow=frozenset({"pedestrian"}), area=True),)
    )
    assert [(f.reason, f.ids) for f in run_gates(in_study, SETTINGS)] == [
        ("ORPHAN_EDGE", ("walk",))
    ]
