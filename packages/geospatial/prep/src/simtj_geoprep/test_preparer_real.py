"""Task 7.6 additions: preparer cases that need the REAL netconvert and are not covered by
``test_netconvert.py``, ``test_artifacts.py``, ``test_task.py`` or ``test_cli.py``.

* one topology-gate mutation per gate (9.9), applied to a network built by the real netconvert,
  each failing with the removed or damaged element's ID;
* a signalised junction, a roundabout and a joined cluster: generated-ID provenance read from
  the real netconvert output;
* a deliberately broken input (an island road) taken through ``prepare_network`` (2.7, 9.7).

All OSM inputs are hand-written SYNTHETIC fixtures near Zona Rio, not observed city data. The
networks are never fabricated: every ``net.xml`` below was written by the real binary (the
mutations edit that output, which is the point of a mutation test). S3/DynamoDB are the labeled
in-memory fakes of ``fakes.py``; nothing here is a cloud run.
"""

from __future__ import annotations

import io
import re
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from simtj_geoprep.artifacts import build_id_mapping, read_net
from simtj_geoprep.net_model import NetModel, net_model_from_sumolib
from simtj_geoprep.netconvert import (
    NetconvertPaths,
    assert_net_offset,
    build_command,
    resolve_netconvert,
    run_netconvert,
)
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.task import PrepJob, PrepPorts, prepare_network
from simtj_geoprep.test_task import (
    AREA,
    INPUT_KEY,
    LIMITS,
    PROJECT,
    Env,
    StepClock,
    assert_failed,
    write_fixture,
)
from simtj_geoprep.test_task import OSM as TASK_OSM
from simtj_geoprep.topology import GateFailure, run_gates

BINARY = resolve_netconvert()
pytestmark = pytest.mark.skipif(BINARY is None, reason="netconvert binary not found")
SETTINGS = ConversionSettings().without_quality_gates()  # tiny synthetic networks

# Signalised crossing: node 3 carries a traffic signal (synthetic).
SIGNALISED_OSM = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="hand-written test fixture">
  <node id="1" lat="32.5300" lon="-117.0220"/>
  <node id="2" lat="32.5300" lon="-117.0180"/>
  <node id="3" lat="32.5300" lon="-117.0200"><tag k="highway" v="traffic_signals"/></node>
  <node id="4" lat="32.5320" lon="-117.0200"/>
  <node id="5" lat="32.5280" lon="-117.0200"/>
  <way id="10"><nd ref="1"/><nd ref="3"/><tag k="highway" v="tertiary"/></way>
  <way id="11"><nd ref="3"/><nd ref="2"/><tag k="highway" v="tertiary"/></way>
  <way id="12"><nd ref="4"/><nd ref="3"/><tag k="highway" v="tertiary"/></way>
  <way id="13"><nd ref="3"/><nd ref="5"/><tag k="highway" v="tertiary"/></way>
</osm>
"""

# Four-arm roundabout (way 20 closes on itself) with one approach road per arm (synthetic).
ROUNDABOUT_OSM = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="hand-written test fixture">
  <node id="1" lat="32.5300" lon="-117.0220"/>
  <node id="2" lat="32.5300" lon="-117.0180"/>
  <node id="4" lat="32.5320" lon="-117.0200"/>
  <node id="5" lat="32.5280" lon="-117.0200"/>
  <node id="21" lat="32.53000" lon="-117.0204"/>
  <node id="22" lat="32.53018" lon="-117.0200"/>
  <node id="23" lat="32.53000" lon="-117.0196"/>
  <node id="24" lat="32.52982" lon="-117.0200"/>
  <way id="10"><nd ref="1"/><nd ref="21"/><tag k="highway" v="tertiary"/></way>
  <way id="11"><nd ref="23"/><nd ref="2"/><tag k="highway" v="tertiary"/></way>
  <way id="12"><nd ref="4"/><nd ref="22"/><tag k="highway" v="tertiary"/></way>
  <way id="13"><nd ref="24"/><nd ref="5"/><tag k="highway" v="tertiary"/></way>
  <way id="20"><nd ref="21"/><nd ref="24"/><nd ref="23"/><nd ref="22"/><nd ref="21"/>
    <tag k="highway" v="tertiary"/><tag k="junction" v="roundabout"/></way>
</osm>
"""

# Two signals 15 m apart on one primary road, each crossed by a side road: netconvert joins them
# into one generated junction (synthetic).
CLUSTER_OSM = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="hand-written test fixture">
  <node id="1" lat="32.5300" lon="-117.0220"/>
  <node id="2" lat="32.5300" lon="-117.0180"/>
  <node id="3" lat="32.53000" lon="-117.02005">
    <tag k="highway" v="traffic_signals"/></node>
  <node id="6" lat="32.53000" lon="-117.01990">
    <tag k="highway" v="traffic_signals"/></node>
  <node id="4" lat="32.5320" lon="-117.0200"/>
  <node id="5" lat="32.5280" lon="-117.0200"/>
  <node id="8" lat="32.53010" lon="-117.02005"/>
  <node id="9" lat="32.52990" lon="-117.01990"/>
  <way id="10"><nd ref="1"/><nd ref="3"/><nd ref="6"/><nd ref="2"/>
    <tag k="highway" v="primary"/></way>
  <way id="12"><nd ref="4"/><nd ref="8"/><nd ref="3"/><tag k="highway" v="secondary"/></way>
  <way id="13"><nd ref="6"/><nd ref="9"/><nd ref="5"/><tag k="highway" v="secondary"/></way>
</osm>
"""

# Motorway (way 40) with a motorway_link on-ramp (way 41) merging into it (synthetic): drives
# netconvert --ramps.guess to add an on-ramp edge and node named after the WAY id.
RAMP_OSM = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="hand-written test fixture">
  <node id="1" lat="32.5300" lon="-117.0300"/>
  <node id="2" lat="32.5300" lon="-117.0250"/>
  <node id="3" lat="32.5300" lon="-117.0200"/>
  <node id="4" lat="32.5300" lon="-117.0150"/>
  <node id="5" lat="32.5280" lon="-117.0260"/>
  <node id="6" lat="32.5290" lon="-117.0230"/>
  <way id="40"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/>
    <tag k="highway" v="motorway"/><tag k="oneway" v="yes"/><tag k="lanes" v="2"/></way>
  <way id="41"><nd ref="5"/><nd ref="6"/><nd ref="3"/>
    <tag k="highway" v="motorway_link"/><tag k="oneway" v="yes"/></way>
</osm>
"""

# Island road (way 14, both directions, no link to the crossing) inside the study box of
# ``test_task.STUDY``: a deliberately broken input for the whole-preparer failure path.
ISLAND_WAY = (
    '  <node id="8" lat="32.5310" lon="-117.0222"/>\n'
    '  <node id="9" lat="32.5310" lon="-117.0210"/>\n'
)
ISLAND_WAY_ELEMENT = (
    '  <way id="14"><nd ref="8"/><nd ref="9"/><tag k="highway" v="tertiary"/></way>\n'
)


def _build(work: Path, osm: str) -> Path:
    """Run the real netconvert on ``osm`` and return the path of the built ``net.xml``."""
    work.mkdir(parents=True, exist_ok=True)
    paths = NetconvertPaths(
        work / "source.osm.xml", work / "network.net.xml", work / "stops.xml", work / "lines.xml"
    )
    paths.osm_file.write_text(osm, encoding="utf-8")
    assert BINARY is not None
    run_netconvert(
        build_command(SETTINGS, paths, BINARY),
        correlation_id="corr-7-6",
        stream=io.StringIO(),
        timeout_seconds=60,
    )
    return paths.net_file


def _model(net_file: Path) -> NetModel:
    return net_model_from_sumolib(read_net(net_file))


@pytest.fixture(scope="module")
def signalised_net(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return _build(tmp_path_factory.mktemp("signalised"), SIGNALISED_OSM)


def _mutate(net_file: Path, tmp_path: Path, edit: Any) -> NetModel:
    """Copy the real net.xml, apply ``edit`` to its text and load it back through sumolib."""
    mutated = tmp_path / "mutated.net.xml"
    text = net_file.read_text(encoding="utf-8")
    new_text = edit(text)
    assert new_text != text, "the mutation did not change the network"
    mutated.write_text(new_text, encoding="utf-8")
    return _model(mutated)


# --- real network passes every gate -------------------------------------------------------


def test_real_signalised_network_passes_every_gate(signalised_net: Path) -> None:
    assert_net_offset(signalised_net)
    model = _model(signalised_net)
    signalised = [j for j in model.junctions if j.tls_id is not None]
    assert [j.junction_id for j in signalised] == ["3"]
    assert signalised[0].controlled_link_count == 16  # four arms x four movements
    assert [len(p.phases) for p in model.tls_programs] == [4]
    assert run_gates(model, SETTINGS) == []


# --- one mutation per gate (9.9), on a REAL netconvert network ---------------------------


def test_removed_outgoing_connections_give_unreachable_region_with_edge_ids(
    signalised_net: Path, tmp_path: Path
) -> None:
    """Edge 13 loses its only outgoing connection (the dead-end U-turn onto -13): both edges
    become unreachable from the core."""

    def edit(text: str) -> str:
        return re.sub(r'\s*<connection from="13" [^>]*/>', "", text)

    failures = run_gates(_mutate(signalised_net, tmp_path, edit), SETTINGS)
    assert failures == [GateFailure("UNREACHABLE_REGION", ("-13", "13"), 2)]


def test_removed_connections_of_an_edge_give_orphan_edge_with_its_id(
    signalised_net: Path, tmp_path: Path
) -> None:
    def edit(text: str) -> str:
        return re.sub(
            r'\s*<connection from="13" [^>]*/>|\s*<connection [^>]*to="13" [^>]*/>', "", text
        )

    failures = run_gates(_mutate(signalised_net, tmp_path, edit), SETTINGS)
    orphan = [f for f in failures if f.reason == "ORPHAN_EDGE"]
    assert orphan == [GateFailure("ORPHAN_EDGE", ("13",), 1)]
    assert [f.reason for f in failures] == ["UNREACHABLE_REGION", "ORPHAN_EDGE"]  # 9.8


def test_connection_to_a_missing_lane_gives_lane_discontinuity_with_junction_id(
    signalised_net: Path,
) -> None:
    # sumolib itself refuses to read a net.xml whose connection names a missing lane (IndexError
    # at read time), so this one mutation is applied to the model read from the real network.
    model = _model(signalised_net)
    index = next(
        i for i, c in enumerate(model.connections) if (c.from_edge_id, c.to_edge_id) == ("12", "13")
    )
    broken = replace(model.connections[index], to_lane_id="13_7")
    connections = model.connections[:index] + (broken,) + model.connections[index + 1 :]
    failures = run_gates(replace(model, connections=connections), SETTINGS)
    assert failures == [GateFailure("LANE_DISCONTINUITY", ("3",), 1)]


def test_removed_signal_program_gives_signal_unresolved_with_junction_id(
    signalised_net: Path, tmp_path: Path
) -> None:
    def edit(text: str) -> str:
        return re.sub(r"\s*<tlLogic .*?</tlLogic>", "", text, flags=re.DOTALL)

    assert run_gates(_mutate(signalised_net, tmp_path, edit), SETTINGS) == [
        GateFailure("SIGNAL_UNRESOLVED", ("3",), 1)
    ]


def test_signal_phase_with_wrong_state_length_gives_signal_unresolved(
    signalised_net: Path, tmp_path: Path
) -> None:
    def edit(text: str) -> str:
        return text.replace('state="GGggrrrrGGggrrrr"', 'state="GGgg"', 1)

    assert run_gates(_mutate(signalised_net, tmp_path, edit), SETTINGS) == [
        GateFailure("SIGNAL_UNRESOLVED", ("3",), 1)
    ]


def test_study_area_flag_decides_whether_an_island_fails_the_unreachable_gate(
    signalised_net: Path, tmp_path: Path
) -> None:
    """Same real network, same damage: edges outside the study area do not count (9.3)."""

    def edit(text: str) -> str:
        return re.sub(r'\s*<connection from="13" [^>]*/>', "", text)

    model = _mutate(signalised_net, tmp_path, edit)
    buffer_only = replace(model, edges=tuple(replace(e, in_study_area=False) for e in model.edges))
    assert [f.reason for f in run_gates(buffer_only, SETTINGS)] == []


# --- generated-ID provenance from the real netconvert -------------------------------------


def test_roundabout_edges_are_generated_splits_of_the_roundabout_way(tmp_path: Path) -> None:
    net_file = _build(tmp_path, ROUNDABOUT_OSM)
    net = read_net(net_file)
    mapping = build_id_mapping(net, "net-roundabout", ())
    edges = {e["edgeId"]: e for e in mapping["edges"]}
    ring = sorted(i for i in edges if i.startswith("20#"))
    assert ring == ["20#0", "20#1", "20#2", "20#3"]
    for edge_id in ring:
        assert edges[edge_id] == {
            "edgeId": edge_id,
            "provenance": "GENERATED",
            "reason": "EDGE_SPLIT",
            "osmWayIds": [20],
        }
    assert edges["10"]["provenance"] == "INHERITED"
    junctions = {j["junctionId"]: j for j in mapping["junctions"]}
    assert junctions["21"] == {"junctionId": "21", "provenance": "INHERITED", "osmNodeIds": [21]}
    assert run_gates(net_model_from_sumolib(net), SETTINGS) == []


def test_joined_signalised_junction_is_a_generated_cluster_with_its_osm_nodes(
    tmp_path: Path,
) -> None:
    net_file = _build(tmp_path, CLUSTER_OSM)
    net = read_net(net_file)
    mapping = build_id_mapping(net, "net-cluster", ())
    junctions = {j["junctionId"]: j for j in mapping["junctions"]}
    assert junctions["cluster_3_6"] == {
        "junctionId": "cluster_3_6",
        "provenance": "GENERATED",
        "reason": "JOINED_CLUSTER",
        "osmNodeIds": [3, 6],
    }
    edges = {e["edgeId"]: e for e in mapping["edges"]}
    assert edges["10#0"] == {
        "edgeId": "10#0",
        "provenance": "GENERATED",
        "reason": "EDGE_SPLIT",
        "osmWayIds": [10],
    }
    # Every generated junction and edge of this real build carries its OSM origin (no empty list).
    assert all(j["osmNodeIds"] for j in mapping["junctions"])
    assert all(e["osmWayIds"] for e in mapping["edges"])
    model = net_model_from_sumolib(net)
    assert [j.junction_id for j in model.junctions if j.tls_id is not None] == ["cluster_3_6"]
    assert run_gates(model, SETTINGS) == []


def test_ramp_guess_generated_ids_are_ramp_guess_and_never_carry_a_way_id_as_node_id(
    tmp_path: Path,
) -> None:
    """Regression: '40#1-AddedOnRampEdge' was EDGE_SPLIT and '40#1-AddedOnRampNode' took the
    WAY id 40 as an osmNodeId. Real netconvert, SYNTHETIC OSM."""
    net_file = _build(tmp_path, RAMP_OSM)
    mapping = build_id_mapping(read_net(net_file), "net-ramp", ())
    ramp_edges = [e for e in mapping["edges"] if "ramp" in e["edgeId"].lower()]
    ramp_junctions = [j for j in mapping["junctions"] if "ramp" in j["junctionId"].lower()]
    assert ramp_edges, "netconvert --ramps.guess added no ramp edge"
    assert ramp_junctions, "netconvert --ramps.guess added no ramp junction"
    for edge in ramp_edges:
        assert (edge["provenance"], edge["reason"]) == ("GENERATED", "RAMP_GUESS")
    for junction in ramp_junctions:
        assert (junction["provenance"], junction["reason"]) == ("GENERATED", "RAMP_GUESS")
    way_ids = {40, 41}
    for junction in mapping["junctions"]:
        assert not way_ids & set(junction["osmNodeIds"]), junction


# --- deliberately broken input through the whole preparer (2.7, 9.7) -----------------------


def test_island_road_in_the_study_area_fails_the_preparer_with_topology_invalid(
    tmp_path: Path,
) -> None:
    env = Env(tmp_path)
    osm = TASK_OSM.replace('  <way id="10">', ISLAND_WAY + '  <way id="10">', 1)
    osm = osm.replace("  <relation", ISLAND_WAY_ELEMENT + "  <relation", 1)
    write_fixture(env.fixture, osm)  # rewrites SHA256SUMS: the source check still passes
    outcome = env.run()
    assert_failed(env, outcome, "TOPOLOGY_INVALID")
    assert env.item["failure"]["reasons"] == [
        {"reason": "UNREACHABLE_REGION", "ids": ["-14", "14"], "count": 2}
    ]
    assert env.blob.puts == []  # no artifact, so no manifest and no revision
    assert env.db.history == ["PREPARING", "VALIDATING", "FAILED"]


# --- unreachable-stub pruning through the whole preparer (9.3a) ------------------------------

# A one-way road from node 1 into a dead end inside the study area (synthetic). It can be
# entered from the network but never left, so it lies outside the largest SCC.
STUB_NODE = '  <node id="15" lat="32.5305" lon="-117.0223"/>\n'
STUB_WAY = (
    '  <way id="15"><nd ref="1"/><nd ref="15"/><tag k="highway" v="residential"/>'
    '<tag k="oneway" v="yes"/></way>\n'
)


def _stub_env(tmp_path: Path) -> Env:
    env = Env(tmp_path)
    osm = TASK_OSM.replace('  <way id="10">', STUB_NODE + '  <way id="10">', 1)
    osm = osm.replace("  <relation", STUB_WAY + "  <relation", 1)
    write_fixture(env.fixture, osm)
    return env


def test_one_way_stub_fails_the_gate_when_pruning_is_off(tmp_path: Path) -> None:
    env = _stub_env(tmp_path)
    outcome = prepare_network(
        PrepJob(PROJECT, AREA, "corr-1", INPUT_KEY, env.fixture, env.work),
        PrepPorts(env.blob, env.db, env.params),
        replace(SETTINGS, prune_unreachable_stubs=False),
        StepClock(),
        limits_prefix=LIMITS,
    )
    assert_failed(env, outcome, "TOPOLOGY_INVALID")
    assert env.item["failure"]["reasons"] == [
        {"reason": "UNREACHABLE_REGION", "ids": ["15"], "count": 1}
    ]


def test_one_way_stub_is_pruned_and_the_area_becomes_ready(tmp_path: Path) -> None:
    env = _stub_env(tmp_path)
    outcome = env.run()  # default settings: pruning on
    assert outcome.outcome == "READY"
    assert env.db.history == ["PREPARING", "VALIDATING", "READY"]
    net = next(v for k, v in env.blob.objects.items() if k.endswith("network.net.xml"))
    assert b'<edge id="15"' not in net
    settings_doc = next(
        v for k, v in env.blob.objects.items() if k.endswith("conversion-settings.json")
    )
    assert b'"--remove-edges.input-file"' in settings_doc
    assert (env.work / "pruned-edges.txt").read_text() == "15\n"
