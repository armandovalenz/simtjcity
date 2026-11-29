"""Patch_Applier over the Zona Río fixture with the real netconvert (tasks 18.2 to 18.4;
Property 2). Nothing here fakes SUMO."""

from __future__ import annotations

import hashlib
import json
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import pytest
import sumolib
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import PatchSet

from simtj_runner.checksums import sha256_checksum
from simtj_runner.errors import RunnerFailure
from simtj_runner.patch.applier import (
    REBUILD_OPTIONS,
    PatchResult,
    apply_patch_set,
    rebuild_args,
    summarize_net,
)
from simtj_runner.patch.transit import parse_base_routes
from simtj_runner.testing.zona_rio import (
    PATCH_SETS,
    base_network_bytes,
    base_network_checksum,
    bus_path,
    netconvert_runner,
    reference_facts,
    roads_with_transit,
)

NETWORK_REVISION = "net-fixture-zona-rio-v1"
PROJECTION = "+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs"


def test_rebuild_options_are_pinned() -> None:
    """Snapshot: every heuristic off, original names kept, normalization disabled (3.1)."""
    assert REBUILD_OPTIONS == (
        "--offset.disable-normalization", "true",
        "--output.original-names", "true",
        "--geometry.remove", "false",
        "--ramps.guess", "false",
        "--junctions.join", "false",
        "--tls.guess", "false",
        "--tls.guess-signals", "false",
        "--tls.join", "false",
    )  # fmt: skip
    assert rebuild_args(Path("/w/cand"), Path("/w/out.net.xml"), with_types=True) == [
        "--node-files", "/w/cand.nod.xml",
        "--edge-files", "/w/cand.edg.xml",
        "--connection-files", "/w/cand.con.xml",
        "--tllogic-files", "/w/cand.tll.xml",
        "--type-files", "/w/cand.typ.xml",
        *REBUILD_OPTIONS,
        "--output-file", "/w/out.net.xml",
    ]  # fmt: skip


def _apply(
    binaries: dict[str, str],
    workdir: Path,
    operations: Any,
    *,
    roads: dict[str, Any] | None = None,
    duration: int = 3600,
) -> PatchResult:
    document = roads if roads is not None else reference_facts().roads
    return apply_patch_set(
        run_id="run-test",
        scenario_version_id="v000001",
        network_revision_id=NETWORK_REVISION,
        operations=operations,
        base_net_bytes=base_network_bytes(),
        projection=PROJECTION,
        roads=document,
        base_routes=parse_base_routes(document),
        duration_seconds=duration,
        workdir=workdir,
        netconvert=netconvert_runner(binaries["netconvert"], workdir),
    )


def _patch_ops(name: str) -> Any:
    return PatchSet.model_validate_json((PATCH_SETS / f"{name}.json").read_text()).operations


@pytest.fixture(scope="session")
def base_net(tmp_path_factory: pytest.TempPathFactory) -> sumolib.net.Net:
    """The base network decompressed and parsed once per session."""
    path = tmp_path_factory.mktemp("base") / "base.net.xml"
    path.write_bytes(base_network_bytes())
    return sumolib.net.readNet(str(path), withInternal=False)


def _edge_ends(net: sumolib.net.Net, edge_id: str) -> tuple[str, str]:
    edge = net.getEdge(edge_id)
    return edge.getFromNode().getID(), edge.getToNode().getID()


@pytest.mark.sumo
def test_an_empty_patch_set_gives_the_network_revision_checksum(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    """3.7: no operation, no rebuild, a byte copy of the base."""
    result = _apply(sumo_binaries, tmp_path, [])
    assert not result.rebuilt
    assert sha256_checksum(result.candidate_net.read_bytes()) == base_network_checksum()
    assert result.tls_additional is None and result.transit_routes is None
    assert json.loads(result.id_map_bytes)["changes"] == []


@pytest.mark.sumo
def test_a_twin_removal_deletes_only_the_twin(
    sumo_binaries: dict[str, str], tmp_path: Path, base_net: sumolib.net.Net
) -> None:
    result = _apply(sumo_binaries, tmp_path, _patch_ops("twin-removal"))
    candidate = sumolib.net.readNet(str(result.candidate_net), withInternal=False)
    assert result.rebuilt
    assert not candidate.hasEdge("-32468211") and candidate.hasEdge("32468211")
    assert _edge_ends(candidate, "32468211") == _edge_ends(base_net, "32468211")
    assert json.loads(result.id_map_bytes)["changes"] == [
        {"change": "REMOVED", "id": "-32468211", "kind": "EDGE", "opIds": ["op-1"]}
    ]
    _assert_id_sets(tmp_path, base_removed={"-32468211"}, base_added=set())


@pytest.mark.sumo
def test_a_lone_reversal_swaps_the_ends_and_keeps_the_id(
    sumo_binaries: dict[str, str], tmp_path: Path, base_net: sumolib.net.Net
) -> None:
    result = _apply(sumo_binaries, tmp_path, _patch_ops("lone-reversal"))
    candidate = sumolib.net.readNet(str(result.candidate_net), withInternal=False)
    old_from, old_to = _edge_ends(base_net, "1030992238")
    assert _edge_ends(candidate, "1030992238") == (old_to, old_from)
    changes = json.loads(result.id_map_bytes)["changes"]
    assert {"change": "REVERSED", "id": "1030992238", "kind": "EDGE", "opIds": ["op-1"]} in changes
    _assert_id_sets(tmp_path, base_removed=set(), base_added=set())


@pytest.mark.sumo
def test_a_lone_two_way_adds_the_reverse_edge(
    sumo_binaries: dict[str, str], tmp_path: Path, base_net: sumolib.net.Net
) -> None:
    result = _apply(sumo_binaries, tmp_path, _patch_ops("lone-two-way"))
    candidate = sumolib.net.readNet(str(result.candidate_net), withInternal=False)
    old_from, old_to = _edge_ends(base_net, "1457385109")
    assert _edge_ends(candidate, "1457385109") == (old_from, old_to)
    assert _edge_ends(candidate, "-1457385109") == (old_to, old_from)
    changes = json.loads(result.id_map_bytes)["changes"]
    assert {"change": "ADDED", "id": "-1457385109", "kind": "EDGE", "opIds": ["op-1"]} in changes
    _assert_id_sets(tmp_path, base_removed=set(), base_added={"-1457385109"})


def _assert_id_sets(workdir: Path, *, base_removed: set[str], base_added: set[str]) -> None:
    """R-02: candidate edges = base - removed + added; the junction set is unchanged."""
    base = summarize_net(workdir / "base.net.xml")
    candidate = summarize_net(workdir / "candidate.net.xml")
    assert set(candidate.edge_ends) == (set(base.edge_ends) - base_removed) | base_added
    assert candidate.junction_ids == base.junction_ids
    assert (candidate.net_offset, candidate.proj_parameter) == (
        base.net_offset,
        base.proj_parameter,
    )


@pytest.mark.sumo
def test_a_changed_phase_is_the_active_program_in_sumo(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    """3.2: SUMO's own SaveTLSSwitchTimes output shows the 40 s green of program ``simtj``
    (the base program holds 80 s)."""
    result = _apply(sumo_binaries, tmp_path, _patch_ops("signal-phase"))
    assert result.tls_additional is not None and not result.rebuilt
    (tmp_path / "events.add.xml").write_text(
        '<additional><timedEvent type="SaveTLSSwitchTimes" source="282877573" '
        'dest="switches.xml"/></additional>'
    )
    (tmp_path / "check.sumocfg").write_text(
        '<configuration><input><net-file value="candidate.net.xml"/>'
        '<additional-files value="tls.add.xml,events.add.xml"/></input>'
        '<time><begin value="0"/><end value="200"/></time>'
        '<report><no-step-log value="true"/></report></configuration>'
    )
    subprocess.run(
        [sumo_binaries["sumo"], "-c", "check.sumocfg"],
        cwd=tmp_path,
        check=True,
        capture_output=True,
    )
    root = sumolib.xml.parse(str(tmp_path / "switches.xml"), "tlsSwitch")
    first = next(iter(root))
    assert first.programID == "simtj"
    assert (float(first.begin), float(first.end)) == (0.0, 40.0)
    changes = json.loads(result.id_map_bytes)["changes"]
    assert changes == [
        {"change": "PROGRAM_ADDED", "id": "282877573", "kind": "TLS_PROGRAM", "opIds": ["op-1"]}
    ]


# --- Property 2 --------------------------------------------------------------------------


@st.composite
def _patch_sets(draw: st.DrawFn) -> list[dict[str, Any]]:
    """Operations over canonical edges, signalized junctions and phases of the reference
    network, at most one per target (RF-02). ``REVERSE_DIRECTION`` is never drawn for a twin
    pair (``validatePatchSet`` rejects it)."""
    facts = reference_facts()
    ops: list[dict[str, Any]] = []
    twin_ids = draw(st.lists(st.sampled_from(facts.twins), unique=True, max_size=2))
    lone_ids = draw(st.lists(st.sampled_from(facts.lones), unique=True, max_size=2))
    for edge_id in twin_ids:
        direction = draw(st.sampled_from(["ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY"]))
        ops.append({"type": "SET_EDGE_DIRECTION", "edgeId": edge_id, "direction": direction})
    for edge_id in lone_ids:
        if draw(st.booleans()):
            ops.append({"type": "REVERSE_DIRECTION", "edgeId": edge_id})
        else:
            direction = draw(st.sampled_from(["ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY"]))
            ops.append({"type": "SET_EDGE_DIRECTION", "edgeId": edge_id, "direction": direction})
    junctions = draw(
        st.lists(st.sampled_from(sorted(facts.signal_phases)), unique=True, max_size=2)
    )
    for junction in junctions:
        phase = draw(st.integers(0, facts.signal_phases[junction] - 1))
        ops.append(
            {
                "type": "SET_SIGNAL_PHASE",
                "junctionId": junction,
                "phaseId": f"phase-{phase}",
                "durationSeconds": draw(st.integers(5, 90)),
            }
        )
    if draw(st.booleans()):
        ops.append(
            {
                "type": "UPSERT_TRANSIT_ROUTE",
                "routeId": "osm-route-2",
                "mode": "BUS",
                "stopIds": ["stop-b", "stop-c"],
                "headwayMinutes": draw(st.integers(1, 60)),
            }
        )
    if draw(st.booleans()):
        ops.append({"type": "REMOVE_TRANSIT_ROUTE", "routeId": "osm-route-1"})
    for index, op in enumerate(ops, start=1):
        op["opId"] = f"op-{index}"
    return ops


_TRANSIT_ROADS: dict[str, Any] = {}


def _transit_roads(binaries: dict[str, str]) -> dict[str, Any]:
    """The reference roads plus three stops and one base route (see ``roads_with_transit``)."""
    if not _TRANSIT_ROADS:
        with tempfile.TemporaryDirectory() as directory:
            net = Path(directory) / "base.net.xml"
            net.write_bytes(base_network_bytes())
            path = bus_path(net)
        _TRANSIT_ROADS.update(roads_with_transit(reference_facts().roads, path))
    return _TRANSIT_ROADS


def _outcome(
    binaries: dict[str, str], operations: Any, roads: dict[str, Any]
) -> tuple[str, dict[str, str]]:
    """Either the checksums of every produced file or the failure's detail code."""
    with tempfile.TemporaryDirectory() as directory:
        workdir = Path(directory)
        try:
            result = _apply(binaries, workdir, operations, roads=roads)
        except RunnerFailure as failure:
            return failure.detail_code, {}
        files = {
            "candidate": result.candidate_net,
            "tls": result.tls_additional,
            "transitAdd": result.transit_additional,
            "transitRoutes": result.transit_routes,
        }
        digests = {
            name: hashlib.sha256(path.read_bytes()).hexdigest()
            for name, path in files.items()
            if path is not None
        }
        digests["idMap"] = hashlib.sha256(result.id_map_bytes).hexdigest()
        digests["rebuilt"] = str(result.rebuilt)
        if not result.rebuilt:
            assert sha256_checksum(result.candidate_net.read_bytes()) == base_network_checksum()
        return "OK", digests


@pytest.mark.sumo
@given(raw=_patch_sets())
def test_property_2_applying_a_patch_set_twice_gives_identical_files(
    sumo_binaries: dict[str, str], raw: list[dict[str, Any]]
) -> None:
    """Feature: simulation-lifecycle, Property 2: Applying a patch set twice gives identical
    files (SUMO)

    Validates: Requirements 3.7, 3.8
    """
    roads = _transit_roads(sumo_binaries)
    operations = PatchSet.model_validate(
        {"schemaVersion": "1.0.0", "baseNetworkRevisionId": NETWORK_REVISION, "operations": raw}
    ).operations
    first = _outcome(sumo_binaries, operations, roads)
    second = _outcome(sumo_binaries, operations, roads)
    assert first == second
