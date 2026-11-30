"""The runner over the Zona Río fixture with the real netconvert, duarouter and sumo (tasks 18.8,
19.5 and the Python half of the G3 checks). Nothing here fakes a SUMO result; the two tests that
use the Fake_Engine say so and assert its label."""

from __future__ import annotations

import bisect
import gzip
import json
import shutil
import tempfile
import time
import xml.etree.ElementTree as ET  # noqa: S405 - the repo's own fixture
from collections.abc import Callable
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any
from unittest import mock

import pytest
import sumolib
from simtj_contracts import parse_contract

from simtj_runner.checksums import sha256_checksum
from simtj_runner.cli import build_inputs, run_local
from simtj_runner.clock import SystemClock
from simtj_runner.control import RunControl
from simtj_runner.engine import SumoEngine
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.logging import JsonLogger
from simtj_runner.ports import EngineControl
from simtj_runner.signals import signalized_links
from simtj_runner.testing.zona_rio import (
    FIXTURE,
    REFERENCE,
    UNREACHABLE_PAIR,
    base_network_bytes,
    bus_path,
    fixture_with_extra_vehicles,
    fixture_with_roads,
    reference_facts,
    roads_with_transit,
)

pytestmark = pytest.mark.sumo

QUIET = JsonLogger(stream=open("/dev/null", "w"))  # noqa: SIM115, PTH123 - process-lifetime sink


@dataclass(frozen=True)
class LocalRun:
    inputs: Path
    out: Path
    info: dict[str, str]
    exit_code: RunnerExit

    @property
    def outputs(self) -> Path:
        return self.out / self.info["outputPrefix"]

    def manifest(self) -> dict[str, Any]:
        return json.loads((self.outputs / "manifest.json").read_text())  # type: ignore[no-any-return]

    def report(self) -> dict[str, Any]:
        return json.loads((self.outputs / "runner-failure.json").read_text())  # type: ignore[no-any-return]

    def events(self) -> list[dict[str, Any]]:
        lines = (self.out / "events.jsonl").read_text().splitlines()
        return [json.loads(line) for line in lines]

    def item(self) -> dict[str, Any]:
        return json.loads((self.out / "run-item.json").read_text())  # type: ignore[no-any-return]

    def text(self, name: str) -> str:
        path = self.outputs / name
        if name.endswith(".gz"):
            return gzip.decompress(path.read_bytes()).decode()
        return path.read_text()


def run_case(
    root: Path,
    *,
    fixture: Path = FIXTURE,
    patch_set: str = "EMPTY",
    seed: int = 42,
    duration: int = 3600,
    telemetry: bool = False,
    engine: str = "sumo",
    clock: Any = None,
    control: RunControl | None = None,
    max_unroutable_fraction: str | None = None,
) -> LocalRun:
    extra: dict[str, Any] = {}
    if max_unroutable_fraction is not None:
        extra["max_unroutable_fraction"] = max_unroutable_fraction
    info = build_inputs(
        fixture=fixture,
        patch_set=patch_set,
        seed=seed,
        duration_seconds=duration,
        telemetry=telemetry,
        out=root / "inputs",
        **extra,
    )
    code = run_local(
        inputs=root / "inputs",
        out=root / "outputs",
        engine_name=engine,
        log=QUIET,
        clock=clock,
        control=control,
    )
    return LocalRun(root / "inputs", root / "outputs", info, code)


@pytest.fixture(scope="session")
def baseline(tmp_path_factory: pytest.TempPathFactory) -> LocalRun:
    """One real baseline run on the Zona Río fixture, shared by the tests that only read it."""
    return run_case(tmp_path_factory.mktemp("baseline"))


@pytest.fixture(scope="session")
def transit_roads() -> tuple[dict[str, Any], list[str]]:
    with tempfile.TemporaryDirectory() as directory:
        net = Path(directory) / "base.net.xml"
        net.write_bytes(base_network_bytes())
        path = bus_path(net)
    return roads_with_transit(reference_facts().roads, path), path


def _write_patch(directory: Path, name: str, operations: list[dict[str, Any]]) -> str:
    document = {
        "schemaVersion": "1.0.0",
        "baseNetworkRevisionId": "net-fixture-zona-rio-v1",
        "operations": operations,
    }
    path = directory / f"{name}.json"
    path.write_text(json.dumps(document))
    return str(path)


# --- the baseline ---------------------------------------------------------------------------


def test_the_baseline_passes_the_finalizer_checks_that_python_can_make(baseline: LocalRun) -> None:
    """16.2 (Python half): the manifest, the checksums of every artifact, the metrics and the
    chunks are all there and agree. The TypeScript verifier runs these same checks."""
    assert baseline.exit_code is RunnerExit.OK
    manifest = baseline.manifest()
    assert manifest["status"] == "SUCCEEDED" and manifest["labels"] == [
        "SIMULATED",
        "SYNTHETIC_DEMAND",
    ]
    assert manifest["sumoVersion"] == "1.28.0" and not manifest["sumoVersion"].endswith("-fake")
    for entry in manifest["artifactChecksums"]:
        path = baseline.out / entry["s3Key"]
        assert sha256_checksum(path.read_bytes()) == entry["checksum"], entry["s3Key"]
    assert {e["s3Key"] for e in manifest["artifactChecksums"]} >= {
        manifest["metricsKey"],
        manifest["candidateIdMapKey"],
        *manifest["trajectoryKeys"],
    }
    manifest_checksum = sha256_checksum((baseline.outputs / "manifest.json").read_bytes())
    item = baseline.item()
    assert item["resultManifestChecksum"] == manifest_checksum and item["status"] == "RUNNING"
    assert (
        manifest["routability"]["requestedTrips"] == manifest["routability"]["routedTrips"] == 300
    )
    assert manifest["vehicleCounts"]["arrived"] > 0
    assert not (baseline.outputs / "fcd.xml").exists()  # trajectories replace it
    assert not (baseline.outputs / "runner-failure.json").exists()


def test_the_manifest_lists_trajectory_windows_and_the_edge_metrics_file(
    baseline: LocalRun,
) -> None:
    """DC-32 X-01 and X-02 with real SUMO: entry k describes trajectoryKeys[k] (chunkIndex k+1,
    the window of the chunk itself, the last end clamped to durationSeconds); edge-metrics.json
    is an EdgeMetrics of this network revision and is checksum-covered."""
    manifest = baseline.manifest()
    keys, windows = manifest["trajectoryKeys"], manifest["trajectoryChunks"]
    assert len(windows) == len(keys) >= 1
    previous_end = 0
    for k, (key, window) in enumerate(zip(keys, windows, strict=True)):
        chunk = json.loads(gzip.decompress((baseline.out / key).read_bytes()))
        assert window["chunkIndex"] == k + 1 == chunk["chunkIndex"]
        assert window["startSimTimeSeconds"] == chunk["startSimTimeSeconds"]
        assert window["startSimTimeSeconds"] >= previous_end
        assert window["startSimTimeSeconds"] < window["endSimTimeSeconds"]
        previous_end = window["endSimTimeSeconds"]
    assert previous_end == manifest["durationSeconds"]
    edge_key = manifest["edgeMetricsKey"]
    assert edge_key == baseline.info["outputPrefix"] + "edge-metrics.json"
    assert edge_key in {e["s3Key"] for e in manifest["artifactChecksums"]}
    document = json.loads((baseline.out / edge_key).read_bytes())
    parsed = parse_contract("EdgeMetrics", document)
    assert parsed.ok, parsed.issues
    assert document["networkRevisionId"] == manifest["networkRevisionId"]
    items = document["items"]
    assert items and [i["edgeId"] for i in items] == sorted(i["edgeId"] for i in items)
    net_edges = {
        e.attrib["id"]
        for e in ET.fromstring(base_network_bytes()).iter("edge")  # noqa: S314 - own fixture
        if e.attrib.get("function") != "internal"
    }
    assert {i["edgeId"] for i in items} <= net_edges
    assert any(i["meanSpeedMps"] > 0 and i["occupancyPercent"] > 0 for i in items)


@dataclass(frozen=True)
class SignalRun:
    """A second real run of the baseline inputs and SUMO's own ``tls-states.xml`` of that run."""

    run: LocalRun
    tls_states: Path


@pytest.fixture(scope="session")
def signal_run(tmp_path_factory: pytest.TempPathFactory) -> SignalRun:
    """The baseline inputs run again, keeping the ``tls-states.xml`` the runner would delete."""
    root = tmp_path_factory.mktemp("signal-run")
    kept = root / "tls-states.copy.xml"
    original = SumoEngine.run

    def run_and_keep(self: SumoEngine, sumocfg_path: Path, **kwargs: Any) -> None:
        original(self, sumocfg_path, **kwargs)
        shutil.copy(sumocfg_path.parent / "tls-states.xml", kept)

    with mock.patch.object(SumoEngine, "run", run_and_keep):
        run = run_case(root)
    return SignalRun(run, kept)


def _network_signals() -> dict[str, int]:
    with tempfile.TemporaryDirectory() as directory:
        net = Path(directory) / "base.net.xml"
        net.write_bytes(base_network_bytes())
        return signalized_links(net)


def test_the_manifest_lists_the_signal_chunks_of_every_signalized_junction(
    baseline: LocalRun,
) -> None:
    """3d-sumo-scene 6.4, 6.5, 6.9, 7.1, 7.6 with real SUMO: ``signalStateKeys`` and
    ``signalStateChunks`` are aligned and ordered inside the run, each chunk file is a valid
    ``SignalStateChunk`` of this run with one entry per signalized junction, its checksum is in
    ``artifactChecksums``, and ``inputSummary`` counts the junctions and transit routes."""
    manifest = baseline.manifest()
    signals = _network_signals()
    assert len(signals) > 0
    keys, windows = manifest["signalStateKeys"], manifest["signalStateChunks"]
    assert keys and len(keys) == len(windows)
    assert manifest["inputSummary"] == {
        "transitRouteCount": 0,
        "signalizedJunctionCount": len(signals),
    }
    checksums = {e["s3Key"]: e["checksum"] for e in manifest["artifactChecksums"]}
    previous_end = 0
    for k, (key, window) in enumerate(zip(keys, windows, strict=True)):
        body = (baseline.out / key).read_bytes()
        assert checksums[key] == sha256_checksum(body)
        chunk = json.loads(gzip.decompress(body))
        assert parse_contract("SignalStateChunk", chunk).ok
        assert key.endswith(f"/signal-states-{k + 1:04d}.json.gz")
        assert chunk["runId"] == manifest["runId"]
        assert chunk["networkRevisionId"] == manifest["networkRevisionId"]
        assert (chunk["chunkIndex"], chunk["startSeconds"], chunk["endSeconds"]) == (
            window["chunkIndex"],
            window["startSeconds"],
            window["endSeconds"],
        )
        assert window["startSeconds"] >= previous_end
        previous_end = window["endSeconds"]
        assert {s["tlsId"]: s["linkCount"] for s in chunk["signals"]} == signals
    assert 0 < previous_end <= manifest["durationSeconds"]
    assert not (baseline.outputs / "tls-states.xml").exists()  # the raw output is not uploaded


def test_the_signal_chunks_replay_the_states_sumo_wrote(signal_run: SignalRun) -> None:
    """3d-sumo-scene 6.3, 6.10 with real SUMO: at every second and for every traffic light, the
    state from the chunk covering that second equals the row of SUMO's own ``tls-states.xml``;
    a state never appears for a second SUMO did not write."""
    from simtj_runner.signals import iter_tls_states

    manifest = signal_run.run.manifest()
    chunks = [
        json.loads(gzip.decompress((signal_run.run.out / key).read_bytes()))
        for key in manifest["signalStateKeys"]
    ]
    index = {
        (chunk["chunkIndex"], s["tlsId"]): (
            [c["t"] for c in s["changes"]],
            [s["initial"], *(c["state"] for c in s["changes"])],
        )
        for chunk in chunks
        for s in chunk["signals"]
    }
    rows = 0
    last_time = 0.0
    for row in iter_tls_states(signal_run.tls_states):
        rows += 1
        last_time = max(last_time, row.time)
        chunk = next(c for c in chunks if c["startSeconds"] <= row.time < c["endSeconds"])
        times, states = index[(chunk["chunkIndex"], row.tls_id)]
        assert states[bisect.bisect_right(times, row.time)] == row.state
    assert rows >= len(_network_signals()) * 100
    assert chunks[-1]["endSeconds"] == int(last_time) + 1


def test_two_runs_of_the_same_inputs_write_byte_identical_signal_chunks(
    baseline: LocalRun, signal_run: SignalRun
) -> None:
    """3d-sumo-scene 6.5: same SUMO output, same compressed bytes, same checksums and the same
    manifest signal fields."""
    first, second = baseline.manifest(), signal_run.run.manifest()
    assert first["signalStateKeys"] == second["signalStateKeys"]
    assert first["signalStateChunks"] == second["signalStateChunks"]
    for key_a, key_b in zip(first["signalStateKeys"], second["signalStateKeys"], strict=True):
        assert (baseline.out / key_a).read_bytes() == (signal_run.run.out / key_b).read_bytes()
    assert first["sumoConfigChecksum"] == second["sumoConfigChecksum"]
    run_sumocfg = baseline.text("run.sumocfg")
    assert "tls-states.add.xml sha256:" in run_sumocfg  # listed in the header with its checksum


def test_the_demand_objects_are_not_modified(baseline: LocalRun) -> None:
    """3.10: the demand revision is only read."""
    demand = FIXTURE / "demand"
    for role, name in (("vtypes", "vtypes.add.xml"), ("routes", "routes.rou.xml")):
        manifest = json.loads((baseline.inputs / baseline.info["runInputManifestKey"]).read_text())
        key = next(a["s3Key"] for a in manifest["artifacts"] if a["role"] == role)
        assert (baseline.inputs / key).read_bytes() == (demand / name).read_bytes()
        assert not (baseline.out / key).exists()
    written = [p for p in baseline.out.rglob("*") if p.is_file() and "/demand/" in p.as_posix()]
    assert written == []


def test_the_teleport_count_is_recorded(baseline: LocalRun) -> None:
    """10.5: the manifest carries ``teleports/@total`` of SUMO's own ``stats.xml``."""
    stats = sumolib.xml.parse_fast(str(baseline.outputs / "stats.xml"), "teleports", ["total"])
    assert baseline.manifest()["teleportCount"] == int(next(iter(stats)).total) >= 0


def test_every_frame_falls_inside_the_network_revision_bbox(baseline: LocalRun) -> None:
    """12.6: trajectory frames are WGS84 ``[lon, lat]`` inside ``bboxWgs84``."""
    west, south, east, north = json.loads((REFERENCE / "manifest.json").read_text())["bboxWgs84"]
    frames = 0
    for key in baseline.manifest()["trajectoryKeys"]:
        chunk = json.loads(gzip.decompress((baseline.out / key).read_bytes()))
        for vehicle in chunk["vehicles"]:
            for _time, lon, lat, speed, heading in vehicle["frames"]:
                frames += 1
                assert west <= lon <= east and south <= lat <= north
                assert 0 <= speed <= 100 and 0 <= heading < 360
    assert frames > 0


def test_one_correlation_id_runs_through_the_local_path(baseline: LocalRun) -> None:
    """15.3 (local path): ``run-input.json``, every event and the manifest share it."""
    manifest_in = json.loads((baseline.inputs / baseline.info["runInputManifestKey"]).read_text())
    correlation = manifest_in["correlationId"]
    assert baseline.manifest()["correlationId"] == correlation
    events = baseline.events()
    assert events and {event["correlationId"] for event in events} == {correlation}
    assert [e["toStatus"] for e in events if e["type"] == "run.stage"] == ["PREPARING", "RUNNING"]
    progress = [e for e in events if e["type"] == "run.progress"]
    assert [e["progressPercent"] for e in progress].count(100) == 1


def test_the_same_inputs_run_twice_give_identical_metrics_and_fingerprint(
    baseline: LocalRun, tmp_path: Path
) -> None:
    """10.6: equal outputs, equal ``metrics.json`` checksums, equal ``runFingerprint``."""
    again = run_case(tmp_path)
    first, second = baseline.manifest(), again.manifest()
    assert first["runFingerprint"] == second["runFingerprint"]
    assert first["sumoConfigChecksum"] == second["sumoConfigChecksum"]
    sums_first = {e["s3Key"].rsplit("/", 1)[1]: e["checksum"] for e in first["artifactChecksums"]}
    sums_second = {e["s3Key"].rsplit("/", 1)[1]: e["checksum"] for e in second["artifactChecksums"]}
    for name in (
        "metrics.json",
        "signal-states-0001.json.gz",
        "trajectories-0001.json.gz",
        "tripinfo.xml.gz",
        "run.sumocfg",
        "edge-metrics.json",
    ):
        assert sums_first[name] == sums_second[name], name


def test_without_the_departure_shift_a_baseline_run_sees_no_arrival(tmp_path: Path) -> None:
    """The known issue: the demand departs from 25,200 s and SUMO runs 0 to 3,600 s. Without
    the runner's re-basing the run ends with ``NO_ARRIVALS`` (11.8); with it (the baseline
    above) 300 trips are simulated. See the deviation note in ``pipeline.py``."""
    with mock.patch("simtj_runner.pipeline.demand_window_start", return_value=0):
        broken = run_case(tmp_path)
    assert broken.exit_code is RunnerExit.SUMO_ERROR
    assert broken.report()["detailCode"] == "NO_ARRIVALS"


def test_a_duration_with_no_arrival_exits_4(tmp_path: Path) -> None:
    """11.8: 60 s is too short for any vehicle to finish its trip."""
    short = run_case(tmp_path, duration=60)
    assert short.exit_code is RunnerExit.SUMO_ERROR
    report = short.report()
    assert report["detailCode"] == "NO_ARRIVALS" and report["category"] == "SUMO_ERROR"
    assert not (short.outputs / "manifest.json").exists()


def test_telemetry_events_are_bounded_and_progress_ends_once_at_100(tmp_path: Path) -> None:
    """4.2, 4.8 with the real engine."""
    run = run_case(tmp_path, telemetry=True)
    assert run.exit_code is RunnerExit.OK
    telemetry = [e for e in run.events() if e["type"] == "run.telemetry"]
    assert telemetry and all(len(e["sample"]["vehicles"]) <= 260 for e in telemetry)
    # Every vehicle carries its class, and each part is numbered (ADR-013).
    for event in telemetry:
        sample = event["sample"]
        assert 1 <= sample["part"] <= sample["partCount"]
        assert all(v["vehicleType"] in {"passenger", "truck", "bus"} for v in sample["vehicles"])
    sequences = [e["sequence"] for e in run.events()]
    assert len(set(sequences)) == len(sequences)


# --- unroutable demand (3.12, 3.13) ----------------------------------------------------------


def test_the_unreachable_pair_really_is_unreachable() -> None:
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "base.net.xml"
        path.write_bytes(base_network_bytes())
        net = sumolib.net.readNet(str(path), withInternal=False)
    first, second = (net.getEdge(edge_id) for edge_id in UNREACHABLE_PAIR)
    assert net.getShortestPath(first, second, vClass="passenger")[0] is None


def test_a_fraction_inside_the_limit_warns_and_leaves_the_trips_out(tmp_path: Path) -> None:
    """3.12: 3 of 303 requested trips (below 2 %) are unroutable: warn, simulate the rest."""
    fixture = fixture_with_extra_vehicles(tmp_path / "fixture", 3)
    run = run_case(tmp_path / "run", fixture=fixture)
    assert run.exit_code is RunnerExit.OK
    routability = run.manifest()["routability"]
    assert (routability["requestedTrips"], routability["unroutableTrips"]) == (303, 3)
    assert routability["byVehicleClass"]["passenger"]["unroutableTrips"] == 3
    listed = json.loads(run.text("unroutable-trips.json"))["unroutableTripIds"]
    assert listed == ["extra_0", "extra_1", "extra_2"]
    warnings = [e for e in run.events() if e["type"] == "run.warning"]
    assert [w["code"] for w in warnings] == ["UNROUTABLE_TRIPS"]
    assert warnings[0]["message"].startswith("3 demand trips")


def test_a_fraction_over_the_limit_exits_3_with_the_three_counts(tmp_path: Path) -> None:
    """3.13: 20 of 320 (6.25 %) is over the 2 % limit: no simulation, counts in the report."""
    fixture = fixture_with_extra_vehicles(tmp_path / "fixture", 20)
    run = run_case(tmp_path / "run", fixture=fixture)
    assert run.exit_code is RunnerExit.VALIDATION_FAILED
    report = run.report()
    assert report["detailCode"] == "UNROUTABLE_OVER_LIMIT"
    assert report["code"] == "DEMAND_UNROUTABLE_THRESHOLD"
    assert report["counts"] == {"requestedTrips": 320, "routedTrips": 300, "unroutableTrips": 20}
    assert run.item()["status"] == "PREPARING"  # never reached RUNNING
    assert not (run.outputs / "manifest.json").exists()


# --- transit (3.4, 3.9, 3.17, 3.22, 3.23) ----------------------------------------------------


def test_base_routes_create_buses_without_a_transit_operation(
    tmp_path: Path, transit_roads: tuple[dict[str, Any], list[str]]
) -> None:
    """3.17, 3.22: a base route runs ``simtj_bus`` flows with no operation."""
    roads, _path = transit_roads
    fixture = fixture_with_roads(tmp_path / "fixture", roads)
    run = run_case(tmp_path / "run", fixture=fixture)
    assert run.exit_code is RunnerExit.OK
    assert run.manifest()["vehicleCounts"]["arrivedTransitBuses"] > 0
    assert "transit_osm-route-1" in run.text("transit.rou.xml")
    buses = [
        t.id
        for t in sumolib.xml.parse(str(_unzip(run, "tripinfo.xml.gz")), "tripinfo")
        if t.vType == "simtj_bus"
    ]
    assert buses and all(b.startswith("transit_osm-route-1.") for b in buses)
    # simtj_bus is the only bus vType and it comes from the transit file alone (3.17).
    assert 'vClass="bus"' not in (FIXTURE / "demand" / "vtypes.add.xml").read_text()
    vehicle_types = {
        v["vehicleType"]
        for key in run.manifest()["trajectoryKeys"]
        for v in json.loads(gzip.decompress((run.out / key).read_bytes()))["vehicles"]
    }
    assert "bus" in vehicle_types


def _unzip(run: LocalRun, name: str) -> Path:
    target = run.out / f"{name}.unzipped.xml"
    target.write_text(run.text(name))
    return target


def test_removing_a_base_route_leaves_no_vehicle_on_it(
    tmp_path: Path, transit_roads: tuple[dict[str, Any], list[str]]
) -> None:
    """3.4: ``REMOVE_TRANSIT_ROUTE`` of a base route: no route, flow or vehicle."""
    roads, _path = transit_roads
    fixture = fixture_with_roads(tmp_path / "fixture", roads)
    patch = _write_patch(
        tmp_path,
        "remove",
        [{"opId": "op-1", "type": "REMOVE_TRANSIT_ROUTE", "routeId": "osm-route-1"}],
    )
    run = run_case(tmp_path / "run", fixture=fixture, patch_set=patch)
    assert run.exit_code is RunnerExit.OK
    assert run.manifest()["vehicleCounts"]["arrivedTransitBuses"] == 0
    assert not (run.outputs / "transit.rou.xml").exists()
    changes = json.loads(run.text("candidate-id-map.json"))["changes"]
    assert changes == [
        {"change": "ROUTE_REMOVED", "id": "osm-route-1", "kind": "ROUTE", "opIds": ["op-1"]}
    ]


def test_an_absent_transit_routes_member_gives_flows_from_upserts_only(
    tmp_path: Path, transit_roads: tuple[dict[str, Any], list[str]]
) -> None:
    """3.23: no ``transitRoutes`` member means no base routes; the upsert alone makes a flow."""
    roads, _path = transit_roads
    without = {k: v for k, v in roads.items() if k != "transitRoutes"}
    fixture = fixture_with_roads(tmp_path / "fixture", without)
    patch = _write_patch(
        tmp_path,
        "upsert",
        [
            {
                "opId": "op-1",
                "type": "UPSERT_TRANSIT_ROUTE",
                "routeId": "osm-route-2",
                "mode": "BUS",
                "stopIds": ["stop-b", "stop-c"],
                "headwayMinutes": 15,
            }
        ],
    )
    run = run_case(tmp_path / "run", fixture=fixture, patch_set=patch)
    assert run.exit_code is RunnerExit.OK
    rou = run.text("transit.rou.xml")
    assert "transit_osm-route-2" in rou and "transit_osm-route-1" not in rou
    assert 'period="900"' in rou


def test_a_base_route_cut_by_a_direction_operation_names_the_route_not_an_op(
    tmp_path: Path, transit_roads: tuple[dict[str, Any], list[str]]
) -> None:
    """3.9: exit 3 naming the ``routeId``; an unchanged base route has no ``opId``. An upserted
    route that is cut names its ``opId``."""
    roads, path = transit_roads
    canonical = path[0].lstrip("-")
    assert canonical in reference_facts().twins
    cut = {
        "opId": "op-1",
        "type": "SET_EDGE_DIRECTION",
        "edgeId": canonical,
        "direction": "ONE_WAY_REVERSE",
    }
    fixture = fixture_with_roads(tmp_path / "fixture", roads)
    base_case = run_case(
        tmp_path / "base", fixture=fixture, patch_set=_write_patch(tmp_path, "cut-base", [cut])
    )
    assert base_case.exit_code is RunnerExit.VALIDATION_FAILED
    report = base_case.report()
    assert report["detailCode"] == "TRANSIT_UNROUTABLE" and report["routeId"] == "osm-route-1"
    assert "opId" not in report

    upsert = {
        "opId": "op-3",
        "type": "UPSERT_TRANSIT_ROUTE",
        "routeId": "osm-route-9",
        "mode": "BUS",
        "stopIds": ["stop-a", "stop-b"],
        "headwayMinutes": 10,
    }
    drop = {"opId": "op-2", "type": "REMOVE_TRANSIT_ROUTE", "routeId": "osm-route-1"}
    patch = _write_patch(tmp_path, "cut-upsert", [cut, drop, upsert])
    upsert_case = run_case(tmp_path / "upsert", fixture=fixture, patch_set=patch)
    assert upsert_case.exit_code is RunnerExit.VALIDATION_FAILED
    report = upsert_case.report()
    assert report["routeId"] == "osm-route-9" and report["opId"] == "op-3"


# --- fingerprint (16.3) ----------------------------------------------------------------------


def test_a_direction_signal_and_transit_run_has_another_fingerprint_and_the_same_revisions(
    baseline: LocalRun, tmp_path: Path, transit_roads: tuple[dict[str, Any], list[str]]
) -> None:
    """16.3: a patch set changes ``runFingerprint`` and nothing about the revisions."""
    roads, _path = transit_roads
    fixture = fixture_with_roads(tmp_path / "fixture", roads)
    patch = _write_patch(
        tmp_path,
        "all-three",
        [
            {"opId": "op-1", "type": "REVERSE_DIRECTION", "edgeId": "1030992238"},
            {
                "opId": "op-2",
                "type": "SET_SIGNAL_PHASE",
                "junctionId": "282878232",
                "phaseId": "phase-0",
                "durationSeconds": 40,
            },
            {
                "opId": "op-3",
                "type": "UPSERT_TRANSIT_ROUTE",
                "routeId": "osm-route-2",
                "mode": "BUS",
                "stopIds": ["stop-b", "stop-c"],
                "headwayMinutes": 15,
            },
        ],
    )
    run = run_case(tmp_path / "run", fixture=fixture, patch_set=patch)
    assert run.exit_code is RunnerExit.OK
    base, changed = baseline.manifest(), run.manifest()
    assert changed["runFingerprint"] != base["runFingerprint"]
    assert changed["networkRevisionId"] == base["networkRevisionId"]
    assert changed["demandRevisionId"] == base["demandRevisionId"]
    kinds = {
        (c["kind"], c["change"]) for c in json.loads(run.text("candidate-id-map.json"))["changes"]
    }
    assert {
        ("EDGE", "REVERSED"),
        ("TLS_PROGRAM", "PROGRAM_ADDED"),
        ("ROUTE", "ROUTE_ADDED"),
    } <= kinds
    assert (run.outputs / "candidate.net.xml.gz").exists() and (
        run.outputs / "tls.add.xml"
    ).exists()


# --- SIGTERM and the fake engine (6.8, 16.4) -------------------------------------------------


class _TerminateAfterFirstBatch:
    """Wraps the engine control: SIGTERM arrives after the first batch."""

    def __init__(self, inner: EngineControl, run_control: RunControl) -> None:
        self._inner, self._run_control = inner, run_control

    def check(self) -> None:
        self._inner.check()

    def on_batch(self, sim_time: float, positions: Callable[[], Any]) -> None:
        self._inner.on_batch(sim_time, positions)
        self._run_control.terminate()

    def on_finished(self) -> None:
        self._inner.on_finished()


def _terminating(engine_class: type, run_control: RunControl) -> Callable[..., Any]:
    original = engine_class.run

    def run(
        self: Any, cfg: Path, *, seed: int, duration_seconds: int, control: EngineControl
    ) -> None:
        original(
            self,
            cfg,
            seed=seed,
            duration_seconds=duration_seconds,
            control=_TerminateAfterFirstBatch(control, run_control),
        )

    return run


def test_sigterm_with_real_sumo_exits_143_within_30_seconds_with_no_manifest(
    tmp_path: Path,
) -> None:
    """6.8: SIGTERM mid-simulation: TraCI closed, SUMO killed, exit 143, no ``manifest.json``."""
    from simtj_runner.engine import SumoEngine

    clock = SystemClock()
    control = RunControl(clock, clock.monotonic(), 3600)
    with mock.patch.object(SumoEngine, "run", _terminating(SumoEngine, control)):
        started = time.monotonic()
        run = run_case(tmp_path, control=control)
        elapsed = time.monotonic() - started
    assert run.exit_code is RunnerExit.TERMINATED and elapsed < 30
    assert not (run.outputs / "manifest.json").exists()
    assert not (run.outputs / "runner-failure.json").exists()
    assert run.item()["status"] == "RUNNING" and "resultManifestChecksum" not in run.item()


def test_the_fake_engine_runs_the_same_pipeline_and_is_labelled_fake(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """16.4: LABELLED FAKE. The manifest's ``sumoVersion`` ends in ``-fake`` and the engine is
    refused without ``SIMTJ_ALLOW_FAKE_ENGINE=1``."""
    from simtj_runner.engine import FakeEngine, FakeEngineRefused

    monkeypatch.delenv("SIMTJ_ALLOW_FAKE_ENGINE", raising=False)
    with pytest.raises(FakeEngineRefused):
        FakeEngine("1.28.0")
    monkeypatch.setenv("SIMTJ_ALLOW_FAKE_ENGINE", "1")
    run = run_case(tmp_path, engine="fake")
    assert run.exit_code is RunnerExit.OK
    assert run.manifest()["sumoVersion"] == "1.28.0-fake"
    assert "generated by FakeEngine, not SUMO" in run.text("tripinfo.xml.gz")
    assert run.manifest()["edgeMetricsKey"].endswith("/outputs/edge-metrics.json")  # fake figures


def test_a_missing_or_empty_signal_output_fails_the_run_and_writes_no_manifest(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """3d-sumo-scene 6.7 (LABELLED FAKE engine): the network has traffic lights and the signal
    output is empty, so the run exits 4 with ``SIGNAL_OUTPUT_INVALID`` and is not SUCCEEDED, as
    an exit code of zero from SUMO is not success."""
    from simtj_runner.engine import FakeEngine

    monkeypatch.setenv("SIMTJ_ALLOW_FAKE_ENGINE", "1")

    def write_empty(directory: Path, net: Path, duration: int, seed: int) -> None:
        (directory / "tls-states.xml").write_text("<tlsStates/>\n", encoding="utf-8")

    monkeypatch.setattr(FakeEngine, "_write_tls_states", staticmethod(write_empty))
    run = run_case(tmp_path, engine="fake")
    assert run.exit_code is RunnerExit.SUMO_ERROR
    assert run.report()["detailCode"] == "SIGNAL_OUTPUT_INVALID"
    assert run.report()["code"] == "INTERNAL_ERROR"  # not retryable
    assert not (run.outputs / "manifest.json").exists()
    assert "resultManifestChecksum" not in run.item()


def test_a_signal_output_that_cannot_be_chunked_within_the_bounds_fails_the_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """3d-sumo-scene 6.6 (LABELLED FAKE engine): a window of one second over the bounds exits 4
    with ``SIGNAL_EXPORT_TOO_LARGE``."""
    from simtj_runner import pipeline, signals

    monkeypatch.setenv("SIMTJ_ALLOW_FAKE_ENGINE", "1")
    monkeypatch.setattr(
        pipeline,
        "export_signals",
        partial(signals.export_signals, bounds=signals.SignalBounds(max_changes=0)),
    )
    run = run_case(tmp_path, engine="fake")
    assert run.exit_code is RunnerExit.SUMO_ERROR
    assert run.report()["detailCode"] == "SIGNAL_EXPORT_TOO_LARGE"
    assert not (run.outputs / "manifest.json").exists()


def test_the_fake_engine_run_lists_labelled_fake_signal_chunks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """LABELLED FAKE: the same pipeline exports the fake engine's signal states, so the manifest
    of a ``-fake`` run still passes the contract."""
    monkeypatch.setenv("SIMTJ_ALLOW_FAKE_ENGINE", "1")
    run = run_case(tmp_path, engine="fake")
    manifest = run.manifest()
    assert manifest["sumoVersion"].endswith("-fake")
    assert manifest["signalStateKeys"] and len(manifest["signalStateKeys"]) == len(
        manifest["signalStateChunks"]
    )
    assert manifest["inputSummary"]["signalizedJunctionCount"] == len(_network_signals())
