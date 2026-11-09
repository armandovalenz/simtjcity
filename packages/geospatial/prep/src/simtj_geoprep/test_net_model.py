from pathlib import Path

import sumolib

from simtj_geoprep.net_model import (
    NetConnection,
    NetEdge,
    NetJunction,
    NetLane,
    NetModel,
    NetPhase,
    NetTlsProgram,
    net_model_from_sumolib,
)
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.topology import MAX_REPORTED_IDS, GateFailure, largest_scc, run_gates

NET_XML = """<net version="1.20">
  <edge id="A" from="j1" to="j2" priority="1">
    <lane id="A_0" index="0" speed="10" length="100" shape="0,0 100,0"/>
  </edge>
  <edge id="B" from="j2" to="j1" priority="1">
    <lane id="B_0" index="0" speed="10" length="100" allow="bus" shape="100,0 0,0"/>
  </edge>
  <junction id="j1" type="priority" x="0" y="0" incLanes="B_0" intLanes="" shape="0,0"/>
  <junction id="j2" type="traffic_light" x="100" y="0" incLanes="A_0" intLanes="" shape="100,0"/>
  <connection from="A" to="B" fromLane="0" toLane="0" dir="s" state="O" tl="j2" linkIndex="0"/>
  <connection from="B" to="A" fromLane="0" toLane="0" dir="s" state="M"/>
  <tlLogic id="j2" type="static" programID="0" offset="0">
    <phase duration="30" state="G"/>
  </tlLogic>
</net>
"""


def _edge(i: str, *, passenger: bool = True, area: bool = True) -> NetEdge:
    allow = frozenset({"passenger"} if passenger else {"bus"})
    return NetEdge(i, "", (NetLane(f"{i}_0", allow),), area)


def _conn(a: str, b: str, j: str = "j") -> NetConnection:
    return NetConnection(j, a, b, f"{a}_0", f"{b}_0")


def _ring() -> NetModel:
    return NetModel(
        edges=(_edge("a"), _edge("b")),
        connections=(_conn("a", "b"), _conn("b", "a")),
        junctions=(NetJunction("j", "t", 1),),
        tls_programs=(NetTlsProgram("t", "0", (NetPhase(10.0, "G"),)),),
    )


def test_largest_scc_picks_biggest_component() -> None:
    arcs = [("a", "b"), ("b", "a"), ("b", "c"), ("c", "d"), ("d", "c"), ("d", "e")]
    assert largest_scc("abcde", arcs) == frozenset("ab")  # tie with {c, d}: smallest IDs win


def test_strongly_connected_model_passes() -> None:
    assert run_gates(_ring(), ConversionSettings()) == []


def test_two_defects_give_two_failures_in_one_call() -> None:
    net = _ring()
    broken = NetModel(
        edges=net.edges + (_edge("z"),),
        connections=net.connections + (_conn("a", "missing", "j9"),),
        junctions=net.junctions,
        tls_programs=(NetTlsProgram("t", "0", (NetPhase(0.0, "G"),)),),
    )
    reasons = [f.reason for f in run_gates(broken, ConversionSettings())]
    assert reasons == [
        "UNREACHABLE_REGION",
        "ORPHAN_EDGE",
        "LANE_DISCONTINUITY",
        "SIGNAL_UNRESOLVED",
    ]


def test_ids_are_capped_at_16_sorted_with_full_count() -> None:
    net = _ring()
    orphans = tuple(_edge(f"o{i:03d}", area=False) for i in range(60))
    failures = run_gates(
        NetModel(net.edges + orphans, net.connections, net.junctions, net.tls_programs),
        ConversionSettings(),
    )
    assert failures == [
        GateFailure("ORPHAN_EDGE", tuple(f"o{i:03d}" for i in range(MAX_REPORTED_IDS)), 60)
    ]


def test_adapter_reads_sumolib_net(tmp_path: Path) -> None:
    path = tmp_path / "n.net.xml"
    path.write_text(NET_XML)
    sumo_net = sumolib.net.readNet(str(path), withInternal=True, withPrograms=True)
    model = net_model_from_sumolib(sumo_net)
    assert [e.edge_id for e in model.edges] == ["A", "B"]
    assert [e.is_vehicle_permitted for e in model.edges] == [True, False]
    assert {(c.from_edge_id, c.to_edge_id) for c in model.connections} == {("A", "B"), ("B", "A")}
    assert NetJunction("j2", "j2", 1) in model.junctions
    assert model.tls_programs[0].phases == (NetPhase(30.0, "G"),)
    assert run_gates(model, ConversionSettings()) == []
