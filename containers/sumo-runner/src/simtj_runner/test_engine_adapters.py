"""Engine (fake half), local adapters, tools and the departure re-basing (tasks 18.2, 19.1,
19.4, 19.5). Tests that need a SUMO binary are in ``test_runner_sumo.py``."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_runner.adapters.aws import DynamoRunStatusStore
from simtj_runner.adapters.local import FileRunStatusStore, FsBlobStore, JsonlEventSink
from simtj_runner.checksums import sha256_checksum
from simtj_runner.cli import build_inputs
from simtj_runner.control import RunControl, RunTerminated
from simtj_runner.demand import drop_vehicles, shift_departures
from simtj_runner.engine import FakeEngine, FakeEngineRefused
from simtj_runner.errors import RunnerFailure
from simtj_runner.events import stage_event
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.logging import JsonLogger
from simtj_runner.ports import ObjectExists, ObjectMissing
from simtj_runner.sumocfg import GeneratedFiles, build_sumocfg
from simtj_runner.testing.zona_rio import FIXTURE
from simtj_runner.tools import parse_version

QUIET = JsonLogger(stream=open("/dev/null", "w"))  # noqa: SIM115, PTH123 - process-lifetime sink
CORRELATION = "11111111-2222-3333-4444-555555555555"


# --- tools ------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Eclipse SUMO sumo 1.28.0\n Build features: x\n", "1.28.0"),
        ("Eclipse SUMO netconvert Version 1.28.0\n", "1.28.0"),
        ("Eclipse SUMO duarouter 2.0.10", "2.0.10"),
        ("sumo 1.28.0", None),
        ("", None),
    ],
)
def test_the_tool_version_is_read_from_the_first_line(text: str, expected: str | None) -> None:
    assert parse_version(text) == expected


# --- departure re-basing ---------------------------------------------------------------------


def _routes(departs: list[str]) -> bytes:
    body = "".join(
        f'<vehicle id="v{i}" type="passenger" depart="{d}"><route edges="a b"/></vehicle>'
        for i, d in enumerate(departs)
    )
    return f"<routes>{body}</routes>".encode()


def test_departures_are_rebased_onto_the_run_clock() -> None:
    shifted = shift_departures(_routes(["25225.00", "25200.00", "28799.50"]), 25200)
    assert [v for v in _departs(shifted)] == ["25.00", "0.00", "3599.50"]


def test_a_zero_offset_changes_no_departure() -> None:
    assert _departs(shift_departures(_routes(["0.00", "12.50"]), 0)) == ["0.00", "12.50"]


def test_a_vehicle_before_the_window_start_exits_3() -> None:
    with pytest.raises(RunnerFailure) as raised:
        shift_departures(_routes(["100.00"]), 25200)
    assert raised.value.detail_code == "DEMAND_DEPART_OUTSIDE_WINDOW"
    assert raised.value.exit_code is RunnerExit.VALIDATION_FAILED


@given(
    departs=st.lists(st.integers(0, 7200), min_size=1, max_size=20),
    offset=st.integers(0, 36000),
)
def test_rebasing_subtracts_the_offset_from_every_departure(
    departs: list[int], offset: int
) -> None:
    raw = _routes([f"{offset + d}.00" for d in departs])
    assert [float(d) for d in _departs(shift_departures(raw, offset))] == [
        float(d) for d in departs
    ]


def test_dropped_vehicles_leave_the_others_untouched() -> None:
    kept = drop_vehicles(_routes(["1.00", "2.00", "3.00"]), {"v1"})
    assert [v for v in _ids(kept)] == ["v0", "v2"]


def _departs(xml: bytes) -> list[str]:
    import xml.etree.ElementTree as ET  # noqa: S405

    return [v.attrib["depart"] for v in ET.fromstring(xml)]  # noqa: S314


def _ids(xml: bytes) -> list[str]:
    import xml.etree.ElementTree as ET  # noqa: S405

    return [v.attrib["id"] for v in ET.fromstring(xml)]  # noqa: S314


# --- the fake engine (LABELLED FAKE) ------------------------------------------------------------


class _Control:
    def __init__(self, terminate_at_batch: int | None = None) -> None:
        self.batches: list[float] = []
        self.finished = 0
        self._terminate_at = terminate_at_batch

    def check(self) -> None:
        if self._terminate_at is not None and len(self.batches) >= self._terminate_at:
            raise RunTerminated

    def on_batch(self, sim_time: float, positions: Any) -> None:
        self.batches.append(sim_time)

    def on_finished(self) -> None:
        self.finished += 1


def _fake_workdir(directory: Path) -> Path:
    (directory / "candidate.net.xml").write_text(
        '<net><location netOffset="0.00,0.00" convBoundary="0.00,0.00,1000.00,500.00" '
        'origBoundary="0,0,1,1" projParameter="!"/></net>'
    )
    (directory / "demand-vtypes.add.xml").write_text("<additional/>")
    (directory / "candidate-routes.rou.xml").write_bytes(
        _routes(["0.00", "5.00", "30.00", "3590.00"])
    )
    files = GeneratedFiles(
        {
            "candidate.net.xml": "sha256:" + "a" * 64,
            "demand-vtypes.add.xml": "sha256:" + "b" * 64,
            "candidate-routes.rou.xml": "sha256:" + "c" * 64,
        }
    )
    config = directory / "run.sumocfg"
    config.write_bytes(
        build_sumocfg(
            seed=7, duration_seconds=3600, sample_seconds=1, files=files, runner_version="0.0.0"
        )
    )
    return config


def test_the_fake_engine_is_refused_without_the_opt_in(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SIMTJ_ALLOW_FAKE_ENGINE", raising=False)
    with pytest.raises(FakeEngineRefused):
        FakeEngine("1.28.0")


def test_the_fake_engine_writes_labelled_outputs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SIMTJ_ALLOW_FAKE_ENGINE", "1")
    engine = FakeEngine("1.28.0")
    assert engine.sumo_version == "1.28.0-fake"
    config = _fake_workdir(tmp_path)
    control = _Control()
    engine.run(config, seed=7, duration_seconds=3600, control=control)  # type: ignore[arg-type]
    assert control.finished == 1 and control.batches[-1] == 3600.0 and len(control.batches) == 360
    for name in ("tripinfo.xml", "summary.xml", "stats.xml", "fcd.xml"):
        assert "generated by FakeEngine, not SUMO" in (tmp_path / name).read_text()
    trips = (tmp_path / "tripinfo.xml").read_text()
    assert trips.count("<tripinfo ") == 3  # the vehicle departing at 3590 s cannot finish


def test_sigterm_with_the_fake_engine_stops_between_batches_and_writes_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """6.8 (fake half): the SIGTERM flag raises at the next batch; no output file exists."""
    monkeypatch.setenv("SIMTJ_ALLOW_FAKE_ENGINE", "1")
    config = _fake_workdir(tmp_path)
    control = _Control(terminate_at_batch=3)
    with pytest.raises(RunTerminated):
        FakeEngine("1.28.0").run(config, seed=7, duration_seconds=3600, control=control)  # type: ignore[arg-type]
    assert len(control.batches) == 3 and control.finished == 0
    assert not (tmp_path / "tripinfo.xml").exists() and not (tmp_path / "fcd.xml").exists()


def test_run_control_raises_after_sigterm_and_after_the_deadline() -> None:
    class Clock:
        value = 0.0

        def now_iso(self) -> str:
            return "2026-01-01T00:00:00.000Z"

        def monotonic(self) -> float:
            return self.value

    clock = Clock()
    control = RunControl(clock, 0.0, 100)
    control.check()
    clock.value = 100.0
    with pytest.raises(RunnerFailure) as raised:
        control.check()
    assert raised.value.exit_code is RunnerExit.TIMEOUT
    clock.value = 1.0
    control.terminate()
    with pytest.raises(RunTerminated):
        control.check()


# --- local adapters -----------------------------------------------------------------------------


def test_fs_blob_store_put_new_fails_if_the_file_exists(tmp_path: Path) -> None:
    store = FsBlobStore(tmp_path / "out", [tmp_path / "in"])
    (tmp_path / "in").mkdir()
    (tmp_path / "in" / "a.json").write_bytes(b"input")
    assert store.get("a.json") == b"input" and store.exists("a.json")
    store.put_new("x/y/z.json", b"1", "application/json", correlation_id=CORRELATION)
    with pytest.raises(ObjectExists):
        store.put_new("x/y/z.json", b"2", "application/json", correlation_id=CORRELATION)
    assert store.get("x/y/z.json") == b"1"
    with pytest.raises(ObjectMissing):
        store.get("nope.json")


@pytest.mark.parametrize("key", ["", "/abs", "a/../b", "a//b", "./a"])
def test_fs_blob_store_refuses_unsafe_keys(tmp_path: Path, key: str) -> None:
    with pytest.raises(ValueError, match="safe relative path"):
        FsBlobStore(tmp_path).put_new(key, b"x", "text/plain", correlation_id=CORRELATION)


def test_jsonl_event_sink_validates_before_appending(tmp_path: Path) -> None:
    sink = JsonlEventSink(tmp_path / "events.jsonl")
    event = stage_event(
        run_id="run-a",
        correlation_id=CORRELATION,
        from_status="QUEUED",
        to_status="PREPARING",
        occurred_at="2026-01-01T00:00:00.000Z",
    )
    sink.publish(event, project_id="prj-a")
    with pytest.raises(ValueError, match="RunEvent"):
        sink.publish({"type": "run.stage"}, project_id="prj-a")
    lines = (tmp_path / "events.jsonl").read_text().splitlines()
    assert len(lines) == 1 and json.loads(lines[0])["toStatus"] == "PREPARING"


def _status(tmp_path: Path) -> FileRunStatusStore:
    store = FileRunStatusStore(
        tmp_path / "run-item.json",
        events=JsonlEventSink(tmp_path / "events.jsonl"),
        log=QUIET,
        now_iso=lambda: "2026-01-01T00:00:00.000Z",
    )
    store.create({"runId": "run-a", "projectId": "prj-a", "status": "QUEUED"})
    return store


def test_the_file_status_store_is_conditional_and_monotonic(tmp_path: Path) -> None:
    store = _status(tmp_path)
    assert (
        store.transition("run-a", "QUEUED", "PREPARING", CORRELATION, {"ecsTaskArn": "arn:x"})
        == "APPLIED"
    )
    assert store.transition("run-a", "QUEUED", "PREPARING", CORRELATION) == "ALREADY_APPLIED"
    assert store.transition("run-a", "QUEUED", "RUNNING", CORRELATION) == "REJECTED"
    assert store.transition("run-a", "PREPARING", "SUCCEEDED", CORRELATION) == "REJECTED"
    assert store.read()["ecsTaskArn"] == "arn:x"
    # the checksum pointer needs status RUNNING (SL-9)
    assert store.record_result_manifest_checksum("run-a", "sha256:" + "a" * 64) is False
    assert store.transition("run-a", "PREPARING", "RUNNING", CORRELATION) == "APPLIED"
    assert store.record_result_manifest_checksum("run-a", "sha256:" + "a" * 64) is True
    assert store.read()["resultManifestChecksum"] == "sha256:" + "a" * 64
    with pytest.raises(FileExistsError):
        store.create({"runId": "run-a"})


def test_a_set_field_that_does_not_belong_to_the_target_is_rejected(tmp_path: Path) -> None:
    store = _status(tmp_path)
    assert (
        store.transition("run-a", "QUEUED", "PREPARING", CORRELATION, {"runFingerprint": "x"})
        == "REJECTED"
    )
    assert store.read()["status"] == "QUEUED"


# --- build-inputs ---------------------------------------------------------------------------------


def test_build_inputs_is_deterministic_and_checksums_cover_the_bytes(tmp_path: Path) -> None:
    kwargs: dict[str, Any] = {
        "fixture": FIXTURE,
        "patch_set": "EMPTY",
        "seed": 42,
        "duration_seconds": 3600,
        "telemetry": False,
    }
    first = build_inputs(out=tmp_path / "a", **kwargs)
    second = build_inputs(out=tmp_path / "b", **kwargs)
    assert first == second and first["runId"].startswith("run-local-42-")
    manifest = json.loads((tmp_path / "a" / first["runInputManifestKey"]).read_text())
    assert sorted(a["role"] for a in manifest["artifacts"]) == sorted(
        ["network", "networkManifest", "roads", "patchSet", "demandManifest", "vtypes", "routes"]
    )
    for artifact in manifest["artifacts"]:
        body = (tmp_path / "a" / artifact["s3Key"]).read_bytes()
        assert sha256_checksum(body) == artifact["checksum"]
    network = next(a for a in manifest["artifacts"] if a["role"] == "network")
    assert network["checksum"] == (
        "sha256:01c356827bd0d16871fb787a4c73baa61b68e756f03e6ac6dae4b57cee474f36"
    )


# --- DynamoDB Local (ddb) -------------------------------------------------------------------------


@pytest.mark.ddb
def test_the_checksum_pointer_is_conditional_on_running_in_dynamodb(ddb: Any) -> None:
    """SL-9 on DynamoDB Local: ``SET resultManifestChecksum`` only while ``status = RUNNING``."""
    from simtj_runner.transition import serialize_item

    store = DynamoRunStatusStore(
        client=ddb.client,
        table=ddb.simulations,
        now_iso=lambda: "2026-01-01T00:00:00.000Z",
        events=_NoEvents(),
        log=QUIET,
    )
    for run_id, status in (("run-ptr-running", "RUNNING"), ("run-ptr-queued", "QUEUED")):
        ddb.client.put_item(
            TableName=ddb.simulations,
            Item=serialize_item(
                {
                    "PK": f"RUN#{run_id}",
                    "SK": "META",
                    "runId": run_id,
                    "projectId": "prj-ddb",
                    "status": status,
                }
            ),
        )
    checksum = "sha256:" + "d" * 64
    assert store.record_result_manifest_checksum("run-ptr-running", checksum) is True
    assert store.record_result_manifest_checksum("run-ptr-queued", checksum) is False
    stored = ddb.client.get_item(
        TableName=ddb.simulations, Key=serialize_item({"PK": "RUN#run-ptr-running", "SK": "META"})
    )["Item"]
    assert stored["resultManifestChecksum"]["S"] == checksum


class _NoEvents:
    def publish(self, event: Any, *, project_id: str) -> None:
        return None
