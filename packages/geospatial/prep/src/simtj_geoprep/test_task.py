"""Network_Preparer tests. The network is built by the REAL netconvert (never fabricated); S3,
DynamoDB and SSM are hand-written in-memory FAKES (``fakes.py``). Nothing here is a cloud run.
The OSM input is a hand-written synthetic crossing, not observed city data."""

from __future__ import annotations

import gzip
import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep import status, task
from simtj_geoprep.artifacts import artifact_keys, sha256_checksum
from simtj_geoprep.boundary import BoxExtent, canonical_box_bytes
from simtj_geoprep.fakes import FakeBlob, FakeDb, FakeParams
from simtj_geoprep.netconvert import resolve_netconvert
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.task import PrepJob, PrepPorts, main, prepare_network

pytestmark = pytest.mark.skipif(resolve_netconvert() is None, reason="netconvert binary not found")

PROJECT, AREA, REVISION = "prj-t1", "area-t1", "net-t1"
INPUT_KEY = f"projects/{PROJECT}/areas/{AREA}/revisions/{REVISION}/boundary.geojson"
LIMITS = "/simtj/test/limits"
# Covers only way 10 (west arm); the other arms are buffer.
STUDY = BoxExtent(west=-117.0225, south=32.5275, east=-117.0201, north=32.5325)
OSM = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="hand-written test fixture">
  <node id="1" lat="32.5300" lon="-117.0220"/>
  <node id="2" lat="32.5300" lon="-117.0180"/>
  <node id="3" lat="32.5300" lon="-117.0200"/>
  <node id="4" lat="32.5320" lon="-117.0200"/>
  <node id="5" lat="32.5280" lon="-117.0200"/>
  <node id="6" lat="32.5300" lon="-117.0210">
    <tag k="highway" v="bus_stop"/><tag k="public_transport" v="platform"/><tag k="bus" v="yes"/>
  </node>
  <node id="7" lat="32.5300" lon="-117.0190">
    <tag k="highway" v="bus_stop"/><tag k="public_transport" v="platform"/><tag k="bus" v="yes"/>
  </node>
  <way id="10"><nd ref="1"/><nd ref="6"/><nd ref="3"/><tag k="highway" v="tertiary"/></way>
  <way id="11"><nd ref="3"/><nd ref="7"/><nd ref="2"/><tag k="highway" v="tertiary"/></way>
  <way id="12"><nd ref="4"/><nd ref="3"/><tag k="highway" v="tertiary"/></way>
  <way id="13"><nd ref="3"/><nd ref="5"/><tag k="highway" v="tertiary"/></way>
  <relation id="100">
    <member type="node" ref="6" role="platform"/><member type="node" ref="7" role="platform"/>
    <member type="way" ref="10" role=""/><member type="way" ref="11" role=""/>
    <tag k="type" v="route"/><tag k="route" v="bus"/><tag k="interval" v="12"/>
  </relation>
</osm>
"""


class StepClock:
    """Injected clock: ``monotonic`` advances by ``tick`` on every read."""

    def __init__(self, tick: float = 0.0) -> None:
        self._now, self._tick = 0.0, tick

    def monotonic(self) -> float:
        self._now += self._tick
        return self._now

    def now_utc(self) -> datetime:
        return datetime(2025, 1, 2, 3, 4, 5, 678000, tzinfo=UTC)


def write_fixture(directory: Path, osm: str = OSM, *, sums: bool = True) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "source.osm.xml.gz").write_bytes(gzip.compress(osm.encode(), mtime=0))
    (directory / "ATTRIBUTION.md").write_text(
        "ODbL-1.0, (c) OpenStreetMap contributors\nExtract date: 2025-01-01\n", encoding="utf-8"
    )
    if sums:
        lines = [
            f"{hashlib.sha256((directory / n).read_bytes()).hexdigest()}  {n}"
            for n in ("ATTRIBUTION.md", "source.osm.xml.gz")
        ]
        (directory / "SHA256SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return directory


class Env:
    def __init__(self, tmp: Path, *, item_status: str = "PENDING") -> None:
        self.blob, self.db = FakeBlob(), FakeDb()
        self.params = FakeParams()
        self.fixture = write_fixture(tmp / "fixture")
        self.work = tmp / "work"
        self.work.mkdir()
        self.db.items[status.study_area_key(PROJECT, AREA)] = {
            "status": item_status,
            "boundaryS3Key": INPUT_KEY,
            "bboxWgs84": [STUDY.west, STUDY.south, STUDY.east, STUDY.north],
        }
        self.blob.objects[INPUT_KEY] = canonical_box_bytes(STUDY)

    @property
    def item(self) -> dict[str, Any]:
        return self.db.items[status.study_area_key(PROJECT, AREA)]

    def run(self, clock: StepClock | None = None) -> task.PrepOutcome:
        job = PrepJob(PROJECT, AREA, "corr-1", INPUT_KEY, self.fixture, self.work)
        return prepare_network(
            job,
            PrepPorts(self.blob, self.db, self.params),
            ConversionSettings().without_quality_gates(),  # tiny synthetic OSM
            clock or StepClock(),
            limits_prefix=LIMITS,
        )


@pytest.fixture
def env(tmp_path: Path) -> Env:
    return Env(tmp_path)


def assert_failed(env: Env, outcome: task.PrepOutcome, code: str) -> None:
    assert (outcome.outcome, outcome.exit_code, outcome.failure_code) == ("FAILED", 2, code)
    assert env.item["status"] == "FAILED"
    assert env.item["failure"]["code"] == code
    assert "networkRevisionId" not in env.item  # 2.7


def test_happy_path_is_ready_with_every_artifact_and_the_manifest_last(env: Env) -> None:
    outcome = env.run()
    assert (outcome.outcome, outcome.exit_code, outcome.network_revision_id) == (
        "READY",
        0,
        REVISION,
    )
    assert env.item["status"] == "READY" and env.item["networkRevisionId"] == REVISION
    assert env.db.history == ["PREPARING", "VALIDATING", "READY"]
    keys = artifact_keys(PROJECT, AREA, REVISION)
    manifest_key = keys["boundary"].replace("boundary.geojson", "manifest.json")
    written = [k for k in env.blob.puts]
    assert INPUT_KEY not in written  # boundary is compared, never rewritten
    assert written[-1] == manifest_key
    assert set(written[:-1]) == {v for r, v in keys.items() if r != "boundary"}
    manifest = json.loads(env.blob.objects[manifest_key])
    assert manifest["source"]["extractDate"] == "2025-01-01"
    assert manifest["createdAt"] == "2025-01-02T03:04:05.678Z"
    for entry in manifest["artifacts"]:  # checksums recompute from the stored bytes
        assert sha256_checksum(env.blob.objects[entry["s3Key"]]) == entry["checksum"]
    roads = json.loads(env.blob.objects[keys["roads"]])
    in_area = {
        f["id"]: f["properties"]["inStudyArea"]
        for f in roads["features"]
        if f["properties"]["kind"] == "edge"
    }
    assert in_area["10"] and not in_area["13"]  # buffer edges are false (2.5)
    assert [r["routeId"] for r in roads["transitRoutes"]] == ["osm-route-100"]
    settings_doc = json.loads(env.blob.objects[keys["conversionSettings"]])
    assert settings_doc["netconvertVersion"] == manifest["netconvertVersion"]


def test_non_pending_item_exits_zero_without_writes(env: Env) -> None:
    env.item["status"] = "READY"
    outcome = env.run()
    assert (outcome.outcome, outcome.exit_code) == ("NOT_PENDING", 0)
    assert env.blob.puts == [] and env.db.history == []


def test_missing_source_fails_with_source_unavailable(env: Env) -> None:
    (env.fixture / "source.osm.xml.gz").unlink()
    assert_failed(env, env.run(), "SOURCE_UNAVAILABLE")
    assert env.blob.puts == []


def test_wrong_checksum_fails_with_source_checksum_mismatch(env: Env) -> None:
    (env.fixture / "source.osm.xml.gz").write_bytes(gzip.compress(b"tampered", mtime=0))
    assert_failed(env, env.run(), "SOURCE_CHECKSUM_MISMATCH")


def test_missing_sums_file_fails_with_source_unavailable(env: Env) -> None:
    (env.fixture / "SHA256SUMS").unlink()
    assert_failed(env, env.run(), "SOURCE_UNAVAILABLE")


def test_lowered_edge_limit_gives_network_too_large_with_measured_count(env: Env) -> None:
    env.params.values[f"{LIMITS}/maxNetworkEdges"] = "3"
    assert_failed(env, env.run(), "NETWORK_TOO_LARGE")
    assert env.item["failure"]["reasons"] == [{"reason": "EDGE_COUNT", "ids": [], "count": 8}]
    assert env.blob.puts == []


def test_deadline_gives_preparation_timeout(env: Env) -> None:
    env.params.values[f"{LIMITS}/maxPreparationSeconds"] = "40"  # deadline = 10 s
    assert_failed(env, env.run(StepClock(tick=4.0)), "PREPARATION_TIMEOUT")
    assert env.blob.puts == []


def test_topology_failure_is_failed_and_writes_no_artifact(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    from simtj_geoprep.topology import GateFailure

    # The gate result is injected here; gate logic itself is covered by test_topology*.py.
    monkeypatch.setattr(task, "run_gates", lambda *_: [GateFailure("ORPHAN_EDGE", ("10",), 1)])
    assert_failed(env, env.run(), "TOPOLOGY_INVALID")
    assert env.item["failure"]["reasons"] == [{"reason": "ORPHAN_EDGE", "ids": ["10"], "count": 1}]
    assert env.blob.puts == [] and "READY" not in env.db.history


def test_unexpected_exception_is_preparation_task_failed(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(*_: Any, **__: Any) -> None:
        raise RuntimeError("secret detail")

    monkeypatch.setattr(task, "extract_osm", boom)
    outcome = env.run()
    assert_failed(env, outcome, "PREPARATION_TASK_FAILED")
    assert "secret detail" not in json.dumps(env.item["failure"])


def test_different_existing_artifact_is_never_overwritten(env: Env) -> None:
    roads_key = artifact_keys(PROJECT, AREA, REVISION)["roads"]
    env.blob.objects[roads_key] = b"other"
    assert_failed(env, env.run(), "MANIFEST_INVALID")
    assert env.blob.objects[roads_key] == b"other"


def test_put_or_match_accepts_an_identical_existing_object_only() -> None:
    blob = FakeBlob()
    task._put_or_match(blob, "k", b"same", "application/json")
    task._put_or_match(blob, "k", b"same", "application/json")  # equal bytes: already written
    with pytest.raises(task.PrepFailure) as raised:
        task._put_or_match(blob, "k", b"different", "application/json")
    assert raised.value.code == "MANIFEST_INVALID"
    assert blob.objects["k"] == b"same"


def test_boundary_object_mismatch_is_manifest_invalid(env: Env) -> None:
    other = BoxExtent(west=-117.03, south=32.52, east=-117.02, north=32.53)
    env.blob.objects[INPUT_KEY] = canonical_box_bytes(other)
    assert_failed(env, env.run(), "MANIFEST_INVALID")
    assert env.blob.puts == []


def test_input_key_that_differs_from_the_item_is_manifest_invalid(env: Env) -> None:
    env.item["boundaryS3Key"] = INPUT_KEY.replace("net-t1", "net-other")
    assert_failed(env, env.run(), "MANIFEST_INVALID")


def test_every_log_line_has_correlation_id_and_steps_have_duration(
    env: Env, capsys: pytest.CaptureFixture[str]
) -> None:
    env.run()
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert lines and all(line["correlationId"] == "corr-1" for line in lines)
    steps = [line for line in lines if "step" in line]
    assert {s["step"] for s in steps} >= {"claim", "netconvert", "write-artifacts", "finish"}
    assert all(isinstance(s["durationMs"], int) for s in steps)


def test_failed_quality_gates_are_logged_at_error_with_reason_count_and_ids(
    env: Env, capsys: pytest.CaptureFixture[str]
) -> None:
    """Requirement 9.10/18: the failing gate is in the log, not only in the DynamoDB item."""
    outcome = prepare_network(
        PrepJob(PROJECT, AREA, "corr-1", INPUT_KEY, env.fixture, env.work),
        PrepPorts(env.blob, env.db, env.params),
        ConversionSettings(),  # production gates; the tiny synthetic OSM has no street names
        StepClock(),
        limits_prefix=LIMITS,
    )
    assert_failed(env, outcome, "TOPOLOGY_INVALID")
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    errors = [x for x in lines if x["level"] == "error" and "reason" in x]
    stored = env.item["failure"]["reasons"]
    assert [(x["reason"], x["count"], x["ids"]) for x in errors] == [
        (r["reason"], r["count"], ",".join(r["ids"][:20])) for r in stored
    ]
    assert "LOW_NAME_COVERAGE" in {x["reason"] for x in errors}
    metrics = [x for x in lines if x["message"] == "network quality metrics"]
    assert len(metrics) == 1 and "name_coverage=0.0000" in metrics[0]["metrics"]
    assert env.blob.puts == []


def test_gate_failure_log_lists_at_most_twenty_ids_and_the_full_count(
    capsys: pytest.CaptureFixture[str],
) -> None:
    run = task._Run(PrepJob(PROJECT, AREA, "corr-1", INPUT_KEY, Path("."), Path(".")), StepClock())
    ids = tuple(f"e{i:03d}" for i in range(50))
    task.log_gate_failures(run, [task.GateFailure("ORPHAN_EDGE", ids, 120)])
    line = json.loads(capsys.readouterr().out)
    assert (line["level"], line["reason"], line["count"]) == ("error", "ORPHAN_EDGE", 120)
    assert line["ids"].split(",") == list(ids[:20])


def test_main_reads_the_environment_and_returns_the_exit_code(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    # main() builds production settings; the synthetic OSM here is too small for the 1.3.0 gates.
    monkeypatch.setattr(
        task, "ConversionSettings", lambda: ConversionSettings().without_quality_gates()
    )
    environ = {
        "PROJECT_ID": PROJECT,
        "CORRELATION_ID": "corr-1",
        "JOB_ID": AREA,
        "INPUT_KEY": INPUT_KEY,
        "SIMTJ_FIXTURE_DIR": str(env.fixture),
        "LIMITS_PARAMETER_PREFIX": LIMITS,
    }
    ports = PrepPorts(env.blob, env.db, env.params)
    assert main(environ, ports=ports, clock=StepClock(), work_dir=env.work) == 0
    assert env.item["status"] == "READY"
    env.item["status"] = "PENDING"
    (env.fixture / "SHA256SUMS").unlink()
    assert main(environ, ports=ports, clock=StepClock(), work_dir=env.work) == 2


def test_main_with_incomplete_environment_exits_2() -> None:
    assert main({"PROJECT_ID": "prj-x"}) == 2


def test_parse_input_key_rejects_a_foreign_project() -> None:
    job = PrepJob("prj-other", AREA, "c", INPUT_KEY, Path("."), Path("."))
    with pytest.raises(task.PrepFailure) as raised:
        task.parse_input_key(job)
    assert raised.value.code == "MANIFEST_INVALID"


def test_limits_prefix_from_env_var_is_the_one_read(env: Env) -> None:
    env.params.values["/simtj/prod/limits/maxNetworkEdges"] = "3"
    environ = {
        "PROJECT_ID": PROJECT,
        "CORRELATION_ID": "corr-1",
        "JOB_ID": AREA,
        "INPUT_KEY": INPUT_KEY,
        "SIMTJ_FIXTURE_DIR": str(env.fixture),
        "LIMITS_PARAMETER_PREFIX": "/simtj/prod/limits",
    }
    ports = PrepPorts(env.blob, env.db, env.params)
    assert main(environ, ports=ports, clock=StepClock(), work_dir=env.work) == 2
    assert env.item["failure"]["code"] == "NETWORK_TOO_LARGE"


@pytest.mark.parametrize("blank", [None, "", "  "])
def test_task_mode_without_prefix_fails_and_never_reads_dev_limits(
    env: Env, blank: str | None
) -> None:
    env.params.values["/simtj/dev/limits/maxNetworkEdges"] = "3"  # would fail if used
    environ = {
        "PROJECT_ID": PROJECT,
        "CORRELATION_ID": "corr-1",
        "JOB_ID": AREA,
        "INPUT_KEY": INPUT_KEY,
        "SIMTJ_FIXTURE_DIR": str(env.fixture),
    }
    if blank is not None:
        environ["LIMITS_PARAMETER_PREFIX"] = blank
    ports = PrepPorts(env.blob, env.db, env.params)
    assert main(environ, ports=ports, clock=StepClock(), work_dir=env.work) == 2
    assert env.item["status"] == "FAILED"
    assert env.item["failure"]["code"] == task.PREPARATION_TASK_FAILED


def test_prepare_network_without_prefix_fails_with_a_clear_prep_failure() -> None:
    with pytest.raises(task.PrepFailure) as raised:
        task.require_limits_prefix(task.resolve_limits_prefix(None, local=False))
    assert raised.value.code == task.PREPARATION_TASK_FAILED
    assert "LIMITS_PARAMETER_PREFIX" in str(raised.value)


def test_local_mode_defaults_to_the_dev_prefix_and_explicit_wins() -> None:
    assert task.resolve_limits_prefix(None, local=True) == "/simtj/dev/limits"
    assert task.resolve_limits_prefix("/simtj/demo/limits", local=True) == "/simtj/demo/limits"
    assert task.resolve_limits_prefix("/simtj/demo/limits", local=False) == "/simtj/demo/limits"


@given(
    prefix=st.one_of(st.none(), st.text(max_size=30)),
    local=st.booleans(),
)
def test_property_limits_prefix_never_defaults_to_dev_outside_local_mode(
    prefix: str | None, local: bool
) -> None:
    """Property: an unset/blank prefix resolves to dev only in local mode; else it is kept."""
    got = task.resolve_limits_prefix(prefix, local=local)
    if prefix is not None and prefix.strip():
        assert got == prefix
    elif local:
        assert got == "/simtj/dev/limits"
    else:
        assert got is None


# --- sidewalks (sidewalk-geometry proposal G-2) -----------------------------------------------
def _stored(env: Env) -> dict[str, bytes]:
    return dict(env.blob.objects)


def test_sidewalks_are_stored_and_listed_in_a_1_1_0_manifest(env: Env) -> None:
    assert env.run().outcome == "READY"
    keys = artifact_keys(PROJECT, AREA, REVISION)
    manifest = json.loads(
        env.blob.objects[keys["boundary"].replace("boundary.geojson", "manifest.json")]
    )
    assert manifest["schemaVersion"] == "1.1.0"
    (entry,) = [a for a in manifest["artifacts"] if a["role"] == "sidewalks"]
    assert entry["s3Key"] == keys["sidewalks"]
    document = json.loads(env.blob.objects[keys["sidewalks"]])
    assert document["visualOnly"] is True and document["dataLabel"] == "DECORATIVE_SIDEWALKS"
    assert document["features"], "the synthetic crossing has tertiary roads, so lines are derived"
    assert {f["properties"]["source"] for f in document["features"]} == {"DERIVED_OFFSET"}
    assert not [f for f in document["features"] if f["id"].startswith("cr:")]  # none mapped


def test_sidewalks_do_not_change_the_network_or_id_mapping_bytes(
    env: Env, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert env.run().outcome == "READY"
    with_sidewalks = _stored(env)

    def boom(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("sidewalks disabled for this comparison")

    monkeypatch.setattr(task, "build_sidewalks", boom)
    other = Env(tmp_path / "other")
    assert other.run().outcome == "READY"
    without = _stored(other)
    keys = artifact_keys(PROJECT, AREA, REVISION)
    assert keys["sidewalks"] in with_sidewalks and keys["sidewalks"] not in without
    for role in ("network", "idMapping", "roads", "networkIdIndex", "featureIndex", "sourceOsm"):
        assert with_sidewalks[keys[role]] == without[keys[role]], role


def test_a_failed_sidewalks_build_leaves_the_revision_ready_without_the_role(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("boom")

    monkeypatch.setattr(task, "build_sidewalks", boom)
    assert env.run().outcome == "READY"
    keys = artifact_keys(PROJECT, AREA, REVISION)
    assert keys["sidewalks"] not in env.blob.objects
    manifest = json.loads(
        env.blob.objects[keys["boundary"].replace("boundary.geojson", "manifest.json")]
    )
    assert "sidewalks" not in [a["role"] for a in manifest["artifacts"]]


# ---- remote fixture (S3 prefix + pinned SHA256SUMS) --------------------------------------------

REMOTE = "fixtures/tijuana-playas-otay/2026-12-01/"


def _publish_fixture(env: Env, prefix: str = REMOTE) -> str:
    """Copy the local fixture into the fake bucket under ``prefix``; return the SHA256SUMS pin."""
    for path in env.fixture.iterdir():
        env.blob.objects[prefix + path.name] = path.read_bytes()
    return hashlib.sha256((env.fixture / "SHA256SUMS").read_bytes()).hexdigest()


def _run_remote(env: Env, pin: str, prefix: str = REMOTE) -> task.PrepOutcome:
    job = PrepJob(
        PROJECT,
        AREA,
        "corr-1",
        INPUT_KEY,
        env.fixture.parent / "no-such-baked-fixture",  # proves the baked copy is not read
        env.work,
        fixture_s3_prefix=prefix,
        fixture_sums_sha256=pin,
    )
    return prepare_network(
        job,
        PrepPorts(env.blob, env.db, env.params),
        ConversionSettings().without_quality_gates(),
        StepClock(),
        limits_prefix=LIMITS,
    )


def test_remote_fixture_happy_path_is_ready_without_the_baked_copy(env: Env) -> None:
    outcome = _run_remote(env, _publish_fixture(env))
    assert (outcome.outcome, outcome.exit_code) == ("READY", 0)
    assert env.item["status"] == "READY"


def test_remote_fixture_with_a_wrong_pin_is_a_checksum_mismatch(env: Env) -> None:
    _publish_fixture(env)
    assert_failed(env, _run_remote(env, "0" * 64), "SOURCE_CHECKSUM_MISMATCH")


def test_remote_fixture_with_a_swapped_source_is_a_checksum_mismatch(env: Env) -> None:
    pin = _publish_fixture(env)
    env.blob.objects[REMOTE + "source.osm.xml.gz"] = gzip.compress(b"<osm/>", mtime=0)
    assert_failed(env, _run_remote(env, pin), "SOURCE_CHECKSUM_MISMATCH")


def test_remote_fixture_with_a_missing_object_is_source_unavailable(env: Env) -> None:
    pin = _publish_fixture(env)
    del env.blob.objects[REMOTE + "source.osm.xml.gz"]
    assert_failed(env, _run_remote(env, pin), "SOURCE_UNAVAILABLE")


def test_remote_fixture_with_a_missing_sums_object_is_source_unavailable(env: Env) -> None:
    pin = _publish_fixture(env)
    del env.blob.objects[REMOTE + "SHA256SUMS"]
    assert_failed(env, _run_remote(env, pin), "SOURCE_UNAVAILABLE")


@pytest.mark.parametrize("name", ["../escape.txt", "/etc/passwd", "a/../../escape.txt"])
def test_remote_fixture_refuses_names_that_leave_the_directory(
    env: Env, tmp_path: Path, name: str
) -> None:
    sums = f"{'a' * 64}  {name}\n".encode()
    env.blob.objects[REMOTE + "SHA256SUMS"] = sums
    env.blob.objects[REMOTE + name.lstrip("/")] = b"x"
    with pytest.raises(task.PrepFailure) as raised:
        task.fetch_fixture(env.blob, REMOTE, hashlib.sha256(sums).hexdigest(), tmp_path / "dest")
    assert raised.value.code == "SOURCE_UNAVAILABLE"
    assert not (tmp_path / "escape.txt").exists()
    assert not (tmp_path / "dest").exists()  # nothing written before the names were checked


@pytest.mark.parametrize("prefix", ["", "/abs/", "no-trailing-slash", "a/../b/", "a b/"])
def test_remote_fixture_refuses_a_bad_prefix(env: Env, tmp_path: Path, prefix: str) -> None:
    with pytest.raises(task.PrepFailure) as raised:
        task.fetch_fixture(env.blob, prefix, "0" * 64, tmp_path / "dest")
    assert raised.value.code == "SOURCE_UNAVAILABLE"


def test_main_reads_the_remote_fixture_environment(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        task, "ConversionSettings", lambda: ConversionSettings().without_quality_gates()
    )
    pin = _publish_fixture(env)
    environ = {
        "PROJECT_ID": PROJECT,
        "CORRELATION_ID": "corr-1",
        "JOB_ID": AREA,
        "INPUT_KEY": INPUT_KEY,
        "SIMTJ_FIXTURE_DIR": str(env.fixture.parent / "no-such-baked-fixture"),
        "SIMTJ_FIXTURE_S3_PREFIX": REMOTE,
        "SIMTJ_FIXTURE_SUMS_SHA256": pin,
        "LIMITS_PARAMETER_PREFIX": LIMITS,
    }
    ports = PrepPorts(env.blob, env.db, env.params)
    assert main(environ, ports=ports, clock=StepClock(), work_dir=env.work) == 0
    assert env.item["status"] == "READY"


@pytest.mark.parametrize("missing", ["SIMTJ_FIXTURE_S3_PREFIX", "SIMTJ_FIXTURE_SUMS_SHA256"])
def test_main_with_half_of_the_remote_fixture_configuration_exits_2(env: Env, missing: str) -> None:
    environ = {
        "PROJECT_ID": PROJECT,
        "CORRELATION_ID": "corr-1",
        "JOB_ID": AREA,
        "INPUT_KEY": INPUT_KEY,
        "SIMTJ_FIXTURE_DIR": str(env.fixture),
        "SIMTJ_FIXTURE_S3_PREFIX": REMOTE,
        "SIMTJ_FIXTURE_SUMS_SHA256": "0" * 64,
        "LIMITS_PARAMETER_PREFIX": LIMITS,
    }
    del environ[missing]
    ports = PrepPorts(env.blob, env.db, env.params)
    assert main(environ, ports=ports, clock=StepClock(), work_dir=env.work) == 2
    assert env.item["status"] == "PENDING"  # nothing was claimed
