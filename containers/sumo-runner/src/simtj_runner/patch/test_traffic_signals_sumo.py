"""ADD_TRAFFIC_SIGNAL / REMOVE_TRAFFIC_SIGNAL over the Zona Río fixture with the real netconvert
and sumo (SL-12 to SL-15). Nothing here fakes SUMO."""

from __future__ import annotations

import gzip
import json
import subprocess
import xml.etree.ElementTree as ET  # noqa: S405 - netconvert's own output
from pathlib import Path
from typing import Any

import pytest
from simtj_contracts import PatchSet

from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.patch import applier
from simtj_runner.patch.applier import (
    PatchResult,
    apply_patch_set,
    plain_export_args,
    summarize_net,
)
from simtj_runner.patch.plain import PlainFiles, parse_plain
from simtj_runner.patch.transit import parse_base_routes
from simtj_runner.test_runner_sumo import run_case
from simtj_runner.testing.plain_builders import signal_op, signal_topology_op
from simtj_runner.testing.zona_rio import base_network_bytes, netconvert_runner, reference_facts

pytestmark = pytest.mark.sumo
NETWORK_REVISION = "net-fixture-zona-rio-v1"
PROJECTION = "+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs"
# An unsignalized (priority) junction with 2 in and 2 out edges, a signalized junction with its own
# program, and a node of a joined signal (``tl`` is another ID), all in the fixture network.
UNSIGNALIZED = "10683011689"
SIGNALIZED = "282877573"
JOINED = "14073401563"
JOINED_TLS = "joinedS_14073401563_cluster_14073401564_14073401565_285735071"


def _ops(*raw: dict[str, Any]) -> list[Any]:
    return list(
        PatchSet.model_validate(
            {
                "schemaVersion": "1.1.0",
                "baseNetworkRevisionId": NETWORK_REVISION,
                "operations": list(raw),
            }
        ).operations
    )


def _apply(binaries: dict[str, str], workdir: Path, *raw: dict[str, Any]) -> PatchResult:
    roads = reference_facts().roads
    return apply_patch_set(
        run_id="run-test",
        scenario_version_id="v000001",
        network_revision_id=NETWORK_REVISION,
        operations=_ops(*raw),
        base_net_bytes=base_network_bytes(),
        projection=PROJECTION,
        roads=roads,
        base_routes=parse_base_routes(roads),
        duration_seconds=3600,
        workdir=workdir,
        netconvert=netconvert_runner(binaries["netconvert"], workdir),
    )


def _junction_type(net: Path, junction: str) -> str:
    for _event, element in ET.iterparse(net, events=("end",)):  # noqa: S314
        if element.tag == "junction" and element.attrib["id"] == junction:
            return element.attrib["type"]
    raise AssertionError(junction)


def _program(net: Path, tl_id: str) -> ET.Element | None:
    for _event, element in ET.iterparse(net, events=("end",)):  # noqa: S314
        if element.tag == "tlLogic" and element.attrib["id"] == tl_id:
            return element
    return None


@pytest.fixture(scope="module")
def cluster(
    sumo_binaries: dict[str, str], tmp_path_factory: pytest.TempPathFactory
) -> frozenset[str]:
    """Junctions of the base network that share ``JOINED_TLS`` (from its plain export)."""
    workdir = tmp_path_factory.mktemp("plain")
    base = workdir / "base.net.xml"
    base.write_bytes(base_network_bytes())
    netconvert_runner(sumo_binaries["netconvert"], workdir)(plain_export_args(base, workdir / "b"))
    plain = parse_plain(
        PlainFiles(
            nod=(workdir / "b.nod.xml").read_bytes(),
            edg=(workdir / "b.edg.xml").read_bytes(),
            con=(workdir / "b.con.xml").read_bytes(),
            tll=(workdir / "b.tll.xml").read_bytes(),
            typ=None,
        )
    )
    return frozenset(n.id for n in plain.nodes if n.tl_id == JOINED_TLS)


def _sumo_accepts(binaries: dict[str, str], net: Path, workdir: Path) -> None:
    """Real SUMO loads the network and runs a few steps (no vehicles needed)."""
    done = subprocess.run(  # noqa: S603
        [
            binaries["sumo"],
            "-n",
            str(net),
            "--begin",
            "0",
            "--end",
            "5",
            "--no-step-log",
            "--no-warnings",
            "true",
        ],
        cwd=workdir,
        capture_output=True,
        text=True,
        check=False,
        timeout=120,
    )
    assert done.returncode == 0, done.stderr[-400:]


@pytest.fixture(scope="module")
def base_summary(tmp_path_factory: pytest.TempPathFactory) -> Any:
    path = tmp_path_factory.mktemp("base") / "base.net.xml"
    path.write_bytes(base_network_bytes())
    return summarize_net(path)


@pytest.mark.sumo
def test_the_fixture_has_the_junctions_these_tests_use(base_summary: Any) -> None:
    assert UNSIGNALIZED in base_summary.junction_ids
    assert UNSIGNALIZED not in base_summary.signalized_junction_ids
    assert SIGNALIZED in base_summary.signalized_junction_ids
    assert JOINED in base_summary.signalized_junction_ids
    assert JOINED not in base_summary.program_ids  # its program has a joined tl ID


@pytest.mark.sumo
def test_add_gives_the_junction_netconvert_default_program(
    sumo_binaries: dict[str, str], tmp_path: Path, base_summary: Any
) -> None:
    result = _apply(sumo_binaries, tmp_path, signal_topology_op("op-1", UNSIGNALIZED, add=True))
    assert result.rebuilt and result.tls_additional is None
    candidate = summarize_net(result.candidate_net)
    assert _junction_type(result.candidate_net, UNSIGNALIZED).startswith("traffic_light")
    assert candidate.signalized_junction_ids == base_summary.signalized_junction_ids | {
        UNSIGNALIZED
    }
    assert candidate.program_ids == base_summary.program_ids | {UNSIGNALIZED}
    assert candidate.edge_ends == base_summary.edge_ends  # no edge ID changed
    assert candidate.junction_ids == base_summary.junction_ids
    program = _program(result.candidate_net, UNSIGNALIZED)
    assert program is not None and program.attrib["type"] == "static"
    assert len(program.findall("phase")) >= 2
    changes = json.loads(result.id_map_bytes)["changes"]
    assert {
        "change": "ADDED", "id": UNSIGNALIZED, "kind": "TLS_PROGRAM", "opIds": ["op-1"]
    } in changes  # fmt: skip


@pytest.mark.sumo
def test_remove_drops_the_program_and_the_signal_type(
    sumo_binaries: dict[str, str], tmp_path: Path, base_summary: Any
) -> None:
    result = _apply(sumo_binaries, tmp_path, signal_topology_op("op-1", SIGNALIZED, add=False))
    assert result.rebuilt
    candidate = summarize_net(result.candidate_net)
    junction_type = _junction_type(result.candidate_net, SIGNALIZED)
    assert not junction_type.startswith("traffic_light")
    assert junction_type in {"priority", "right_before_left", "allway_stop", "priority_stop"}
    assert candidate.signalized_junction_ids == base_summary.signalized_junction_ids - {SIGNALIZED}
    assert candidate.program_ids == base_summary.program_ids - {SIGNALIZED}
    assert candidate.edge_ends == base_summary.edge_ends
    assert {
        "change": "REMOVED", "id": SIGNALIZED, "kind": "TLS_PROGRAM", "opIds": ["op-1"]
    } in json.loads(result.id_map_bytes)["changes"]  # fmt: skip


@pytest.mark.sumo
def test_add_and_remove_together_in_one_patch_set(
    sumo_binaries: dict[str, str], tmp_path: Path, base_summary: Any
) -> None:
    result = _apply(
        sumo_binaries,
        tmp_path,
        signal_topology_op("op-1", UNSIGNALIZED, add=True),
        signal_topology_op("op-2", SIGNALIZED, add=False),
    )
    candidate = summarize_net(result.candidate_net)
    assert candidate.signalized_junction_ids == (
        base_summary.signalized_junction_ids | {UNSIGNALIZED}
    ) - {SIGNALIZED}


@pytest.mark.sumo
def test_set_signal_phase_on_an_added_junction_resolves_against_the_generated_program(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    """SL-15: ``phase-0`` of an added signal is the first phase of the generated program, and two
    applications of one patch set are byte-identical."""
    ops = (
        signal_topology_op("op-1", UNSIGNALIZED, add=True),
        signal_op("op-2", UNSIGNALIZED, "phase-0", 17),
    )
    (tmp_path / "a").mkdir()
    first = _apply(sumo_binaries, tmp_path / "a", *ops)
    assert first.tls_additional is not None
    generated = _program(first.candidate_net, UNSIGNALIZED)
    assert generated is not None
    program = ET.parse(first.tls_additional).getroot().find("tlLogic")  # noqa: S314
    assert program is not None and program.attrib["programID"] == "simtj"
    phases = program.findall("phase")
    base_phases = generated.findall("phase")
    assert phases[0].attrib["duration"] == "17"
    assert [p.attrib["state"] for p in phases] == [p.attrib["state"] for p in base_phases]
    assert [p.attrib["duration"] for p in phases[1:]] == [
        p.attrib["duration"] for p in base_phases[1:]
    ]
    (tmp_path / "b").mkdir()
    second = _apply(sumo_binaries, tmp_path / "b", *ops)
    assert second.candidate_net.read_bytes() == first.candidate_net.read_bytes()
    assert second.tls_additional is not None
    assert second.tls_additional.read_bytes() == first.tls_additional.read_bytes()
    assert second.id_map_bytes == first.id_map_bytes


@pytest.mark.sumo
def test_phase_beyond_the_generated_program_exits_3(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    with pytest.raises(RunnerFailure) as caught:
        _apply(
            sumo_binaries,
            tmp_path,
            signal_topology_op("op-1", UNSIGNALIZED, add=True),
            signal_op("op-2", UNSIGNALIZED, "phase-99", 17),
        )
    assert caught.value.exit_code is RunnerExit.VALIDATION_FAILED
    assert caught.value.detail_code == "SIGNAL_TARGET_UNKNOWN"


@pytest.mark.sumo
def test_set_signal_phase_on_a_removed_junction_exits_3_before_netconvert(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    with pytest.raises(RunnerFailure) as caught:
        _apply(
            sumo_binaries,
            tmp_path,
            signal_topology_op("op-1", SIGNALIZED, add=False),
            signal_op("op-2", SIGNALIZED, "phase-0", 20),
        )
    failure = caught.value
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert failure.detail_code == "SIGNAL_CONFLICT" and failure.code == "CONFLICTING_OPERATIONS"
    assert failure.op_id == "op-2" and "op-1" in failure.message


@pytest.mark.sumo
def test_remove_on_a_joined_signal_member_regenerates_the_program_of_the_rest(
    sumo_binaries: dict[str, str], tmp_path: Path, base_summary: Any, cluster: frozenset[str]
) -> None:
    """SL-14: the removed member is unsignalized; the other members of its joined signal stay
    ``traffic_light`` under the same TLS ID with a netconvert-generated program, and the
    rebuilt network loads in real SUMO."""
    result = _apply(sumo_binaries, tmp_path, signal_topology_op("op-1", JOINED, add=False))
    assert result.rebuilt
    summary = summarize_net(result.candidate_net)
    members = cluster
    assert len(members) > 1 and JOINED in members
    assert JOINED not in summary.signalized_junction_ids
    rest = members - {JOINED}
    assert rest <= summary.signalized_junction_ids
    assert JOINED_TLS in summary.program_ids
    program = _program(result.candidate_net, JOINED_TLS)
    assert program is not None and program.attrib.get("programID") == "0"
    # Nothing else lost its signal.
    assert summary.signalized_junction_ids == base_summary.signalized_junction_ids - {JOINED}
    changes = {
        (c["kind"], c["change"], c["id"], tuple(c["opIds"]))
        for c in json.loads(result.id_map_bytes)["changes"]
    }
    assert {
        ("TLS_PROGRAM", "REMOVED", JOINED, ("op-1",)),
        ("TLS_PROGRAM", "REGENERATED", JOINED_TLS, ("op-1",)),
    } <= changes
    _sumo_accepts(sumo_binaries, result.candidate_net, tmp_path)


@pytest.mark.sumo
def test_remove_until_one_member_is_left_keeps_the_tls_id(
    sumo_binaries: dict[str, str], tmp_path: Path, cluster: frozenset[str]
) -> None:
    members = sorted(cluster)
    keep = members[0]
    result = _apply(
        sumo_binaries,
        tmp_path,
        *[
            signal_topology_op(f"op-{i}", junction, add=False)
            for i, junction in enumerate(members[1:], start=1)
        ],
    )
    summary = summarize_net(result.candidate_net)
    assert summary.signalized_junction_ids >= {keep}
    assert not (summary.signalized_junction_ids & set(members[1:]))
    assert JOINED_TLS in summary.program_ids
    _sumo_accepts(sumo_binaries, result.candidate_net, tmp_path)


@pytest.mark.sumo
def test_removing_every_member_of_a_joined_signal_drops_its_program(
    sumo_binaries: dict[str, str], tmp_path: Path, cluster: frozenset[str]
) -> None:
    members = sorted(cluster)
    result = _apply(
        sumo_binaries,
        tmp_path,
        *[signal_topology_op(f"op-{i}", j, add=False) for i, j in enumerate(members, start=1)],
    )
    summary = summarize_net(result.candidate_net)
    assert not (summary.signalized_junction_ids & set(members))
    assert JOINED_TLS not in summary.program_ids
    _sumo_accepts(sumo_binaries, result.candidate_net, tmp_path)


@pytest.mark.sumo
def test_set_signal_phase_on_a_remaining_cluster_member_exits_3(
    sumo_binaries: dict[str, str], tmp_path: Path, cluster: frozenset[str]
) -> None:
    other = sorted(cluster - {JOINED})[0]
    with pytest.raises(RunnerFailure) as caught:
        _apply(
            sumo_binaries,
            tmp_path,
            signal_topology_op("op-1", JOINED, add=False),
            signal_op("op-2", other, "phase-0", 20),
        )
    failure = caught.value
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert failure.detail_code == "SIGNAL_CONFLICT" and failure.code == "CONFLICTING_OPERATIONS"
    assert failure.op_id == "op-2" and "op-1" in failure.message


@pytest.mark.sumo
def test_a_full_run_with_an_added_and_a_removed_signal_simulates_the_candidate_network(
    tmp_path: Path,
) -> None:
    """The whole runner path: apply, simulate, validate. The run SUCCEEDS on the edited network,
    and the candidate network it ships carries the change."""
    document = {
        "schemaVersion": "1.1.0",
        "baseNetworkRevisionId": NETWORK_REVISION,
        "operations": [
            signal_topology_op("op-1", UNSIGNALIZED, add=True),
            signal_topology_op("op-2", SIGNALIZED, add=False),
        ],
    }
    patch = tmp_path / "signals.json"
    patch.write_text(json.dumps(document))
    run = run_case(tmp_path / "run", patch_set=str(patch))
    assert run.exit_code is RunnerExit.OK
    shipped = tmp_path / "candidate.net.xml"
    shipped.write_bytes(gzip.decompress((run.outputs / "candidate.net.xml.gz").read_bytes()))
    summary = summarize_net(shipped)
    assert UNSIGNALIZED in summary.signalized_junction_ids
    assert SIGNALIZED not in summary.signalized_junction_ids
    assert run.manifest()["runFingerprint"]
    kinds = {
        (c["kind"], c["change"], c["id"])
        for c in json.loads(run.text("candidate-id-map.json"))["changes"]
    }
    assert {("TLS_PROGRAM", "ADDED", UNSIGNALIZED), ("TLS_PROGRAM", "REMOVED", SIGNALIZED)} <= kinds


def _write_patch(tmp_path: Path, *raw: dict[str, Any]) -> str:
    path = tmp_path / "patch.json"
    path.write_text(
        json.dumps(
            {
                "schemaVersion": "1.1.0",
                "baseNetworkRevisionId": NETWORK_REVISION,
                "operations": list(raw),
            }
        )
    )
    return str(path)


@pytest.mark.sumo
def test_a_phase_edit_on_a_joined_signal_names_the_tls_and_the_run_succeeds(
    tmp_path: Path,
) -> None:
    """SL-16, the production bug of run-01m8pmmnda2r88bgzypzsb3n4n: the program of a joined
    signal's junction must carry the TLS ID (the node's ``tl``), not the junction ID. With the
    junction ID real SUMO stops with "No initial signal plan loaded for tls"."""
    patch = _write_patch(
        tmp_path,
        signal_op("op-1", JOINED, "phase-0", 41),
        signal_op("op-2", JOINED, "phase-2", 17),
    )
    run = run_case(tmp_path / "run", patch_set=patch, duration=300)
    assert run.exit_code is RunnerExit.OK
    program = next(
        element
        for element in ET.fromstring(run.text("tls.add.xml"))  # noqa: S314 - our own output
        if element.tag == "tlLogic"
    )
    assert program.attrib["id"] == JOINED_TLS and program.attrib["id"] != JOINED
    assert program.attrib["programID"] == "simtj"
    phases = program.findall("phase")
    assert phases[0].attrib["duration"] == "41" and phases[2].attrib["duration"] == "17"
    changes = json.loads(run.text("candidate-id-map.json"))["changes"]
    assert {(c["kind"], c["change"], c["id"], tuple(c["opIds"])) for c in changes} >= {
        ("TLS_PROGRAM", "PROGRAM_ADDED", JOINED_TLS, ("op-1", "op-2"))
    }


@pytest.mark.sumo
def test_a_program_for_an_unknown_tls_exits_3_and_the_sumo_stderr_reaches_the_task_log(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The old behaviour (program ID = junction ID) is injected on purpose, to see real SUMO's
    refusal: exit 3 ``SIGNAL_PROGRAM_REJECTED`` (the cause is the patch set), SUMO's own text only
    in the task's stderr with paths reduced, never in the report."""
    real = applier.tls_programs_for_ops

    def junction_named(*args: Any, **kwargs: Any) -> list[Any]:
        return [program.with_attr("id", JOINED) for program in real(*args, **kwargs)]

    monkeypatch.setattr(applier, "tls_programs_for_ops", junction_named)
    patch = _write_patch(tmp_path, signal_op("op-1", JOINED, "phase-0", 41))
    run = run_case(tmp_path / "run", patch_set=patch, duration=300)
    assert run.exit_code is RunnerExit.VALIDATION_FAILED
    report = run.report()
    assert report["detailCode"] == "SIGNAL_PROGRAM_REJECTED" and report["exitCode"] == 3
    assert report["category"] == "VALIDATION_FAILED" and "op-1" in report["message"]
    assert "signal plan" not in json.dumps(report)
    assert "No initial signal plan loaded for tls" in capsys.readouterr().err
