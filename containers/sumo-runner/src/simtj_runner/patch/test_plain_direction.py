"""Plain network and direction operations (tasks 13.1, 13.3, 13.4; Property 19)."""

from __future__ import annotations

import gzip
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.patch.direction import (
    IdChange,
    affected_junctions,
    apply_direction_ops,
    find_twins,
    reverse_edge_id,
)
from simtj_runner.patch.plain import (
    PlainFiles,
    PlainFormatError,
    PlainNetwork,
    parse_plain,
    reverse_shape,
    write_plain,
)
from simtj_runner.testing.plain_builders import (
    connection,
    direction_op,
    edge,
    network,
    node,
    operations,
    small_network,
    tl_connection,
    tl_logic,
)

REPO_ROOT = Path(__file__).resolve().parents[5]
REFERENCE_NET = REPO_ROOT / "fixtures" / "zona-rio" / "reference" / "network.net.xml.gz"


def _apply(net: PlainNetwork, *raw: dict[str, Any]) -> tuple[PlainNetwork, list[IdChange]]:
    return apply_direction_ops(net, operations(list(raw)), find_twins(net))


# --- 13.1 plain XML ----------------------------------------------------------------------


def test_write_then_parse_then_write_gives_identical_bytes() -> None:
    files = write_plain(small_network())
    again = write_plain(parse_plain(files))
    assert again == files
    assert parse_plain(files) == small_network()


def test_parse_keeps_unknown_attributes_params_and_attribute_order() -> None:
    net = small_network()
    parsed = parse_plain(write_plain(net))
    first = parsed.edges[0]
    assert [name for name, _ in first.attrs] == [name for name, _ in net.edges[0].attrs]
    assert first.lanes[0].children[0].get("key") == "origId"


def test_parse_reads_netconvert_formatting() -> None:
    raw = PlainFiles(
        nod=b'<?xml version="1.0" encoding="UTF-8"?>\n<!-- generated -->\n'
        b'<nodes version="1.20" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n'
        b'    <location netOffset="0.00,0.00" projParameter="+proj=utm"/>\n'
        b'    <node id="1" x="0.00" y="0.00" type="priority"/>\n</nodes>\n',
        edg=b'<edges><edge id="a" from="1" to="2" numLanes="1" speed="5.56">\n'
        b'<lane index="0" speed="5.56"/></edge><roundabout edges="a b"/></edges>',
        con=b'<connections><connection from="a" to="b" fromLane="0" toLane="0"/></connections>',
        tll=b'<tlLogics><tlLogic id="1" type="static" programID="0" offset="0">'
        b'<phase duration="5"  state="rrrr"/></tlLogic></tlLogics>',
    )
    net = parse_plain(raw)
    assert [n.id for n in net.nodes] == ["1"]
    assert net.edges[0].lanes[0].index == 0
    assert net.roundabouts[0].edge_ids == ("a", "b")
    assert net.tl_logics[0].phases[0].duration == "5"
    assert net.has_types_file is False and write_plain(net).typ is None


def test_an_unexpected_top_level_element_is_an_error() -> None:
    files = write_plain(small_network())
    bad = PlainFiles(files.nod, b"<edges><surprise/></edges>", files.con, files.tll, files.typ)
    with pytest.raises(PlainFormatError):
        parse_plain(bad)
    with pytest.raises(PlainFormatError):
        parse_plain(PlainFiles(b"<edges/>", files.edg, files.con, files.tll))


def test_a_dtd_is_refused() -> None:
    files = write_plain(small_network())
    evil = b'<!DOCTYPE nodes [<!ENTITY x "y">]><nodes/>'
    with pytest.raises(PlainFormatError):
        parse_plain(PlainFiles(evil, files.edg, files.con, files.tll))


def test_reverse_shape_reverses_points_and_keeps_their_text() -> None:
    assert reverse_shape("0.00,0.00 5.00,1.00,0.5 9.99,0.00") == "9.99,0.00 5.00,1.00,0.5 0.00,0.00"


@pytest.mark.sumo
def test_real_netconvert_plain_export_round_trips_and_rebuilds(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    """The Zona Río reference network: export with the real netconvert, parse, write, rebuild
    with the real netconvert, and compare the edge ID set."""
    base = tmp_path / "base.net.xml"
    with gzip.open(REFERENCE_NET, "rb") as source, base.open("wb") as target:
        shutil.copyfileobj(source, target)
    plain = tmp_path / "plain"
    subprocess.run(
        [sumo_binaries["netconvert"], "--sumo-net-file", str(base), "--plain-output-prefix",
         str(plain), "--plain-output.lanes", "true", "--offset.disable-normalization", "true"],
        check=True, capture_output=True,
    )  # fmt: skip
    files = PlainFiles(
        nod=Path(f"{plain}.nod.xml").read_bytes(),
        edg=Path(f"{plain}.edg.xml").read_bytes(),
        con=Path(f"{plain}.con.xml").read_bytes(),
        tll=Path(f"{plain}.tll.xml").read_bytes(),
        typ=Path(f"{plain}.typ.xml").read_bytes(),
    )
    net = parse_plain(files)
    assert len(net.edges) == 3027 and len(net.nodes) == 1439 and len(net.tl_logics) == 40
    written = write_plain(net)
    assert parse_plain(written) == net
    assert write_plain(parse_plain(written)) == written
    out = tmp_path / "rebuilt"
    out.mkdir()
    for name, data in (("nod", written.nod), ("edg", written.edg), ("con", written.con),
                       ("tll", written.tll), ("typ", written.typ or b"")):  # fmt: skip
        (out / f"p.{name}.xml").write_bytes(data)
    rebuilt = out / "rebuilt.net.xml"
    subprocess.run(
        [sumo_binaries["netconvert"], "--node-files", str(out / "p.nod.xml"), "--edge-files",
         str(out / "p.edg.xml"), "--connection-files", str(out / "p.con.xml"), "--tllogic-files",
         str(out / "p.tll.xml"), "--type-files", str(out / "p.typ.xml"),
         "--offset.disable-normalization", "true", "--output.original-names", "true",
         "--geometry.remove", "false", "--ramps.guess", "false", "--junctions.join", "false",
         "--tls.guess", "false", "--tls.guess-signals", "false", "--tls.join", "false",
         "--output-file", str(rebuilt)],
        check=True, capture_output=True,
    )  # fmt: skip
    import sumolib

    old = {e.getID() for e in sumolib.net.readNet(str(base), withInternal=False).getEdges()}
    new = {e.getID() for e in sumolib.net.readNet(str(rebuilt), withInternal=False).getEdges()}
    assert old == new


# --- 13.3 one example per row of the design table ---------------------------------------


def test_twins_are_edges_with_swapped_junctions() -> None:
    assert find_twins(small_network()) == {"e1": "-e1"}
    assert reverse_edge_id("e3") == "-e3" and reverse_edge_id("-e3") == "e3"


def test_twin_one_way_forward_deletes_the_twin() -> None:
    base = small_network()
    result, changes = _apply(base, direction_op("op-1", "e1", "ONE_WAY_FORWARD"))
    assert [e.id for e in result.edges] == ["e1", "e2", "e3"]
    assert result.edge_by_id()["e1"] == base.edge_by_id()["e1"]  # untouched, byte for byte
    assert result.nodes == base.nodes
    assert changes == [
        IdChange("EDGE", "-e1", "REMOVED", ("op-1",)),
        IdChange("TLS_PROGRAM", "B", "REGENERATED", ("op-1",)),
    ]
    # connections and crossings at both end junctions are gone, the one at C stays
    assert [(c.from_edge, c.to_edge) for c in result.connections] == [("e2", "e3")]
    assert result.crossings == ()
    # the signalized end junction loses its program and tl links, and stays traffic_light
    assert result.tl_logics == () and result.tl_connections == ()
    assert result.node_by_id()["B"].get("type") == "traffic_light"


def test_twin_one_way_reverse_deletes_the_canonical_edge() -> None:
    base = small_network()
    result, changes = _apply(base, direction_op("op-1", "e1", "ONE_WAY_REVERSE"))
    assert [e.id for e in result.edges] == ["-e1", "e2", "e3"]
    assert result.edge_by_id()["-e1"] == base.edge_by_id()["-e1"]
    assert changes[0] == IdChange("EDGE", "e1", "REMOVED", ("op-1",))


def test_twin_two_way_changes_nothing() -> None:
    base = small_network()
    result, changes = _apply(base, direction_op("op-1", "e1", "TWO_WAY"))
    assert result == base and changes == []


def test_reverse_direction_on_a_twin_pair_is_rejected() -> None:
    with pytest.raises(RunnerFailure) as raised:
        _apply(small_network(), direction_op("op-9", "e1"))
    failure = raised.value
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert failure.detail_code == "DIRECTION_TARGET_INVALID"
    assert failure.op_id == "op-9"


def test_lone_one_way_forward_changes_nothing() -> None:
    base = small_network()
    result, changes = _apply(base, direction_op("op-1", "e3", "ONE_WAY_FORWARD"))
    assert result == base and changes == []


@pytest.mark.parametrize(
    "raw", [direction_op("op-1", "e3", "ONE_WAY_REVERSE"), direction_op("op-1", "e3")]
)
def test_lone_reverse_swaps_from_to_and_reverses_the_shape(raw: dict[str, Any]) -> None:
    base = small_network()
    result, changes = _apply(base, raw)
    before, after = base.edge_by_id()["e3"], result.edge_by_id()["e3"]
    assert (after.from_node, after.to_node) == ("D", "C")
    assert after.shape == "300.00,0.00 250.00,10.00 200.00,0.00"
    for name in ("id", "priority", "type", "numLanes", "speed"):
        assert after.get(name) == before.get(name)
    assert all(lane.get("shape") is None for lane in after.lanes)  # derived data is recomputed
    assert [lane.get("speed") for lane in after.lanes] == [
        lane.get("speed") for lane in before.lanes
    ]
    assert changes == [IdChange("EDGE", "e3", "REVERSED", ("op-1",))]
    assert [(c.from_edge, c.to_edge) for c in result.connections] == [("e1", "e2"), ("-e1", "e1")]


def test_lone_two_way_adds_the_reverse_edge_with_spread_right() -> None:
    base = small_network()
    result, changes = _apply(base, direction_op("op-1", "e3", "TWO_WAY"))
    assert [e.id for e in result.edges] == ["-e1", "e1", "e2", "e3", "-e3"]
    forward, added = result.edge_by_id()["e3"], result.edge_by_id()["-e3"]
    assert forward.get("spreadType") == "right" and added.get("spreadType") == "right"
    assert (added.from_node, added.to_node) == ("D", "C")
    assert added.shape == "300.00,0.00 250.00,10.00 200.00,0.00"
    assert added.get("numLanes") == forward.get("numLanes") and added.get("speed") == "13.89"
    assert changes == [IdChange("EDGE", "-e3", "ADDED", ("op-1",))]


def test_lone_two_way_fails_when_the_reverse_id_is_a_non_twin_edge() -> None:
    net = network(
        nodes=[node("A", 0, 0), node("B", 100, 0), node("C", 200, 0)],
        edges=[edge("e", "A", "B"), edge("-e", "C", "A")],
    )
    with pytest.raises(RunnerFailure) as raised:
        _apply(net, direction_op("op-2", "e", "TWO_WAY"))
    assert raised.value.detail_code == "DIRECTION_TARGET_INVALID"


@pytest.mark.parametrize("direction", ["ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY"])
def test_a_non_canonical_twin_is_rejected(direction: str) -> None:
    with pytest.raises(RunnerFailure) as raised:
        _apply(small_network(), direction_op("op-3", "-e1", direction))
    assert raised.value.detail_code == "DIRECTION_TARGET_INVALID"


def test_unknown_edge_and_repeated_target_are_rejected() -> None:
    with pytest.raises(RunnerFailure):
        _apply(small_network(), direction_op("op-1", "nope", "TWO_WAY"))
    # the PatchSet contract (RF-02) already refuses two operations on one target
    with pytest.raises(ValueError, match="contract"):
        operations(
            [
                direction_op("op-1", "e3", "ONE_WAY_REVERSE"),
                direction_op("op-2", "e3", "TWO_WAY"),
            ]
        )
    # the runner still refuses it defensively
    first = SimpleNamespace(type="SET_EDGE_DIRECTION", op_id="op-1", edge_id="e3",
                            direction="ONE_WAY_REVERSE")  # fmt: skip
    second = SimpleNamespace(type="SET_EDGE_DIRECTION", op_id="op-2", edge_id="e3",
                             direction="TWO_WAY")  # fmt: skip
    net = small_network()
    with pytest.raises(RunnerFailure) as raised:
        apply_direction_ops(net, [first, second], find_twins(net))
    assert raised.value.op_id == "op-2"


def test_affected_junctions_name_the_operations_that_regenerate_them() -> None:
    base = small_network()
    ops = operations([direction_op("op-1", "e1", "ONE_WAY_FORWARD"), direction_op("op-2", "e3")])
    assert affected_junctions(base, ops, find_twins(base)) == {
        "A": ("op-1",),
        "B": ("op-1",),
        "C": ("op-2",),
        "D": ("op-2",),
    }
    unchanged = operations([direction_op("op-1", "e1", "TWO_WAY")])
    assert affected_junctions(base, unchanged, find_twins(base)) == {}


def test_a_roundabout_with_a_changed_edge_is_dropped() -> None:
    from dataclasses import replace

    from simtj_runner.patch.plain import PlainRoundabout

    base = replace(
        small_network(),
        roundabouts=(PlainRoundabout("roundabout", (("edges", "e3 e2"),)),),
    )
    result, _ = _apply(base, direction_op("op-1", "e3"))
    assert result.roundabouts == ()


# --- Property 19 -------------------------------------------------------------------------


@st.composite
def _scenarios(draw: st.DrawFn) -> dict[str, Any]:
    node_count = draw(st.integers(2, 8))
    signalized = draw(st.sets(st.integers(0, node_count - 1), max_size=3))
    nodes = [
        node(
            f"n{i}",
            100.0 * i,
            10.0 * (i % 4),
            "traffic_light" if i in signalized else "priority",
        )
        for i in range(node_count)
    ]
    road_count = draw(st.integers(1, 8))
    edges = []
    roads: list[tuple[str, bool]] = []  # (canonical id, is twin pair)
    for index in range(road_count):
        a = draw(st.integers(0, node_count - 1))
        b = draw(st.integers(0, node_count - 1).filter(lambda x, a=a: x != a))
        twin = draw(st.booleans())
        pa, pb = (100.0 * a, 10.0 * (a % 4)), (100.0 * b, 10.0 * (b % 4))
        shape = draw(st.sampled_from([None, [pa, ((pa[0] + pb[0]) / 2, 5.0), pb]]))
        edges.append(edge(f"r{index}", f"n{a}", f"n{b}", shape, lanes=draw(st.integers(1, 3))))
        if twin:
            rshape = None if shape is None else list(reversed(shape))
            edges.append(edge(f"-r{index}", f"n{b}", f"n{a}", rshape, spread="center"))
        roads.append((f"r{index}", twin))
    connections = []
    tl_connections = []
    for first in edges:
        for second in edges:
            if first.to_node == second.from_node and draw(st.booleans()):
                connections.append(connection(first.id, second.id))
                node_ref = next(n for n in nodes if n.id == first.to_node)
                if node_ref.tl_id is not None:
                    tl_connections.append(
                        tl_connection(first.id, second.id, node_ref.tl_id, len(tl_connections))
                    )
    tls = [tl_logic(f"n{i}", [("30", "GG"), ("5", "yy"), ("25", "rr")]) for i in sorted(signalized)]
    net = network(nodes, edges, connections, tls, tl_connections)
    chosen = draw(st.lists(st.sampled_from(roads), unique=True, max_size=len(roads)))
    ops = []
    for position, (road, twin) in enumerate(chosen):
        directions = ["ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY"]
        pick = draw(st.sampled_from(directions if twin else [*directions, "REVERSE"]))
        ops.append(direction_op(f"op-{position}", road, None if pick == "REVERSE" else pick))
    defect = draw(st.sampled_from([None, None, "reverse_on_pair", "non_canonical"]))
    pairs = [road for road, twin in roads if twin]
    if defect and pairs:
        victim = draw(st.sampled_from(pairs))
        ops = [op for op in ops if op["edgeId"] not in (victim, f"-{victim}")]
        if defect == "reverse_on_pair":
            ops.append(direction_op("op-x", victim))
        else:
            ops.append(direction_op("op-x", f"-{victim}", "TWO_WAY"))
    else:
        defect = None
    return {"net": net, "ops": ops, "roads": dict(roads), "defect": defect}


@given(scenario=_scenarios())
def test_property_19_direction_operations_change_only_their_targets(
    scenario: dict[str, Any],
) -> None:
    """Feature: simulation-lifecycle, Property 19: Direction operations change only their
    targets

    Validates: Requirements 3.1, 3.6
    """
    net: PlainNetwork = scenario["net"]
    raw_ops: list[dict[str, Any]] = scenario["ops"]
    roads: dict[str, bool] = scenario["roads"]
    ops = operations(raw_ops)
    if scenario["defect"] is not None:
        with pytest.raises(RunnerFailure) as raised:
            apply_direction_ops(net, ops, find_twins(net))
        assert raised.value.detail_code == "DIRECTION_TARGET_INVALID"
        return
    result, changes = apply_direction_ops(net, ops, find_twins(net))

    # reference model of ED-1, written from the table, not from the implementation
    removed: dict[str, str] = {}
    reversed_ids: dict[str, str] = {}
    added: dict[str, str] = {}
    for raw in raw_ops:
        road, op_id = raw["edgeId"], raw["opId"]
        direction = raw.get("direction")
        if roads[road]:
            if direction == "ONE_WAY_FORWARD":
                removed[f"-{road}"] = op_id
            elif direction == "ONE_WAY_REVERSE":
                removed[road] = op_id
        elif direction in (None, "ONE_WAY_REVERSE"):
            reversed_ids[road] = op_id
        elif direction == "TWO_WAY":
            added[f"-{road}"] = op_id

    before = {e.id for e in net.edges}
    after = {e.id for e in result.edges}
    assert after == (before - set(removed)) | set(added)
    assert result.nodes == net.nodes  # the junction ID set is unchanged
    touched = set(reversed_ids) | {k[1:] for k in added}
    for old in net.edges:
        if old.id in removed or old.id in touched:
            continue
        assert result.edge_by_id()[old.id] == old  # attributes and shape byte for byte
    for road in reversed_ids:
        new, old = result.edge_by_id()[road], net.edge_by_id()[road]
        assert (new.from_node, new.to_node) == (old.to_node, old.from_node)
        assert new.shape == (None if old.shape is None else reverse_shape(old.shape))
    for new_id in added:
        new, forward = result.edge_by_id()[new_id], result.edge_by_id()[new_id[1:]]
        assert (new.from_node, new.to_node) == (forward.to_node, forward.from_node)
    edge_changes = {c.id: c for c in changes if c.kind == "EDGE"}
    expected = {
        **{i: ("REMOVED", o) for i, o in removed.items()},
        **{i: ("REVERSED", o) for i, o in reversed_ids.items()},
        **{i: ("ADDED", o) for i, o in added.items()},
    }
    assert {i: (c.change, c.op_ids[0]) for i, c in edge_changes.items()} == expected
    assert all(len(c.op_ids) == 1 for c in edge_changes.values())

    # connections and signal programs at the end junctions of a changed edge are regenerated
    end_nodes: dict[str, set[str]] = {}
    for old in net.edges:
        key = old.id if old.id in removed or old.id in touched else None
        key = key or (old.id[1:] if old.id.startswith("-") and old.id[1:] in touched else None)
        if key is None:
            continue
        op = removed.get(old.id) or reversed_ids.get(old.id) or added.get(f"-{old.id}")
        if old.id.startswith("-") and old.id[1:] in touched:
            op = added.get(old.id) or reversed_ids.get(old.id[1:])
        for end in (old.from_node, old.to_node):
            end_nodes.setdefault(end, set()).add(op or "")
    for conn in result.connections:
        assert next(e for e in net.edges if e.id == conn.from_edge).to_node not in end_nodes
    signalized_ends = {n for n in end_nodes if n in {t.id for t in net.tl_logics}}
    assert {t.id for t in result.tl_logics} == {t.id for t in net.tl_logics} - signalized_ends
    tls_changes = {c.id for c in changes if c.kind == "TLS_PROGRAM"}
    assert tls_changes == signalized_ends
    assert [c for c in changes if c.kind == "JUNCTION"] == []
    assert changes == sorted(changes, key=lambda c: (c.kind, c.id, c.change))
