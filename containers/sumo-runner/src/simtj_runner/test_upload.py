"""Ordered uploader (tasks 19.2, 19.3; Property 26)."""

from __future__ import annotations

from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES, parse_contract
from simtj_demand.routability import ClassCounts

from simtj_runner.checksums import sha256_checksum
from simtj_runner.control import RunTerminated
from simtj_runner.demand import RunRoutability
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.manifest import (
    OutputKeys,
    StageTimingsData,
    VehicleCountsData,
    build_result_manifest,
    manifest_bytes,
)
from simtj_runner.testing.zona_rio import RecordingStore
from simtj_runner.upload import OrderedUploader, UploadOrderError

CORRELATION = "11111111-2222-3333-4444-555555555555"
ID_BODY = st.from_regex(r"[a-z0-9][a-z0-9-]{0,20}", fullmatch=True)
OUTPUT_NAMES = [
    "candidate-id-map.json",
    "unroutable-trips.json",
    "run.sumocfg",
    "candidate.net.xml.gz",
    "tls.add.xml",
    "transit.add.xml",
    "transit.rou.xml",
    "candidate-routes.rou.xml.gz",
    "tripinfo.xml.gz",
    "summary.xml.gz",
    "stats.xml",
]


def _inputs(project: str, run: str) -> Any:
    def artifact(role: str, name: str) -> dict[str, str]:
        return {
            "role": role,
            "s3Key": f"projects/{project}/{name}",
            "checksum": "sha256:" + "a" * 64,
        }

    document = {
        "schemaVersion": "1.0.0",
        "runId": run,
        "projectId": project,
        "scenarioId": "scn-up",
        "scenarioVersionId": "v000001",
        "networkRevisionId": "net-up",
        "demandRevisionId": "demand-up",
        "interventionsChecksum": "sha256:" + "b" * 64,
        "seed": 42,
        "durationSeconds": 3600,
        "maxRuntimeSeconds": 600,
        "maxUnroutableFraction": "0.05",
        "telemetry": False,
        "outputPrefix": f"projects/{project}/runs/{run}/outputs/",
        "correlationId": CORRELATION,
        "createdAt": "2026-01-01T00:00:00.000Z",
        "artifacts": [
            artifact(role, f"{role}.bin")
            for role in (
                "network",
                "networkManifest",
                "roads",
                "patchSet",
                "demandManifest",
                "vtypes",
                "routes",
            )
        ],
    }
    result = parse_contract("RunInputManifest", document)
    assert result.ok, result.issues
    return result.value


def _manifest(inputs: Any, keys: OutputKeys, checksums: dict[str, str], map_key: str) -> Any:
    by_class = {c: ClassCounts(0, 0, 0) for c in VEHICLE_CLASSES}
    by_class["passenger"] = ClassCounts(2, 2, 0)
    return build_result_manifest(
        inputs=inputs,
        sumo_version="1.28.0",
        sumo_config_checksum="sha256:" + "c" * 64,
        keys=keys,
        chunk_count=1,
        candidate_id_map_key=map_key,
        unroutable_trips_key=None,
        artifact_checksums=checksums,
        routability=RunRoutability(2, 2, 0, by_class, ()),
        counts=VehicleCountsData(2, 2, 0, 0, 0),
        teleports=0,
        timings=StageTimingsData(0.1, 0.2, 0.3, 0.4),
    )


@given(
    project=ID_BODY,
    run=ID_BODY,
    names=st.lists(st.sampled_from(OUTPUT_NAMES), unique=True, min_size=1),
    bodies=st.lists(st.binary(max_size=64), min_size=14, max_size=14),
    metrics_body=st.binary(max_size=64),
    chunk_body=st.binary(max_size=64),
)
def test_property_26_outputs_stay_under_the_prefix_and_the_manifest_is_last(
    project: str,
    run: str,
    names: list[str],
    bodies: list[bytes],
    metrics_body: bytes,
    chunk_body: bytes,
) -> None:
    """Feature: simulation-lifecycle, Property 26: Outputs stay under the prefix, are never
    overwritten, and the manifest is last

    Validates: Requirements 2.5, 5.11, 13.3, 13.5
    """
    project_id, run_id = f"prj-{project}", f"run-{run}"
    keys = OutputKeys(project_id, run_id)
    store = RecordingStore()
    uploader = OrderedUploader(store, keys, CORRELATION)
    expected: dict[str, bytes] = {keys.metrics: metrics_body}
    uploader.put("metrics.json", metrics_body, "application/json")
    chunk_key = keys.trajectory(1)
    uploader.put(chunk_key, chunk_body, "application/gzip")
    expected[chunk_key] = chunk_body
    for name, body in zip(names, bodies, strict=False):
        uploader.put(name, body, "application/octet-stream")
        expected[keys.output(name)] = body
    map_key = keys.output("candidate-id-map.json")
    if map_key not in expected:
        uploader.put("candidate-id-map.json", b"{}", "application/json")
        expected[map_key] = b"{}"
    manifest = _manifest(_inputs(project_id, run_id), keys, uploader.checksums, map_key)
    manifest_checksum = uploader.put_manifest(manifest)

    written = [key for key, _type, _corr in store.puts]
    assert all(key.startswith(keys.prefix) for key in written)
    assert all(correlation == CORRELATION for _key, _type, correlation in store.puts)
    assert written[-1] == keys.manifest and written.count(keys.manifest) == 1
    assert manifest_checksum == sha256_checksum(manifest_bytes(manifest))
    assert uploader.checksums == {k: sha256_checksum(v) for k, v in expected.items()}
    # A second write of different bytes under an existing key fails with exit 6; the same
    # bytes are accepted (an upload retried inside one process).
    other = OrderedUploader(store, keys, CORRELATION)
    other.put("candidate-id-map.json", expected[map_key], "application/json")
    with pytest.raises(RunnerFailure) as raised:
        other.put("candidate-id-map.json", expected[map_key] + b"x", "application/json")
    assert raised.value.exit_code is RunnerExit.INFRASTRUCTURE_ERROR


def _uploader(**kwargs: Any) -> tuple[OrderedUploader, RecordingStore, OutputKeys]:
    keys = OutputKeys("prj-u", "run-u")
    store = RecordingStore(**kwargs)
    return OrderedUploader(store, keys, CORRELATION), store, keys


def test_manifest_json_is_refused_by_put() -> None:
    uploader, _store, keys = _uploader()
    for name in ("manifest.json", keys.manifest):
        with pytest.raises(UploadOrderError):
            uploader.put(name, b"{}", "application/json")


def test_a_key_outside_the_prefix_is_refused() -> None:
    uploader, _store, _keys = _uploader()
    with pytest.raises(UploadOrderError):
        uploader.put("projects/prj-u/runs/run-other/outputs/metrics.json", b"x", "text/plain")
    with pytest.raises(UploadOrderError):
        uploader.put("../escape.json", b"x", "text/plain")


def test_the_manifest_is_written_once_and_nothing_follows_it() -> None:
    uploader, _store, keys = _uploader()
    uploader.put("metrics.json", b"m", "application/json")
    uploader.put(keys.trajectory(1), b"t", "application/gzip")
    uploader.put("candidate-id-map.json", b"{}", "application/json")
    manifest = _manifest(
        _inputs("prj-u", "run-u"), keys, uploader.checksums, keys.output("candidate-id-map.json")
    )
    uploader.put_manifest(manifest)
    with pytest.raises(UploadOrderError):
        uploader.put_manifest(manifest)
    with pytest.raises(UploadOrderError):
        uploader.put("stats.xml", b"x", "application/xml")


def test_a_terminated_run_does_not_write_the_manifest() -> None:
    """6.8: the SIGTERM flag is checked before the manifest PUT."""
    flag = {"terminated": False}
    keys = OutputKeys("prj-u", "run-u")
    store = RecordingStore()
    uploader = OrderedUploader(store, keys, CORRELATION, lambda: flag["terminated"])
    uploader.put("metrics.json", b"m", "application/json")
    uploader.put(keys.trajectory(1), b"t", "application/gzip")
    uploader.put("candidate-id-map.json", b"{}", "application/json")
    manifest = _manifest(
        _inputs("prj-u", "run-u"), keys, uploader.checksums, keys.output("candidate-id-map.json")
    )
    flag["terminated"] = True
    with pytest.raises(RunTerminated):
        uploader.put_manifest(manifest)
    assert keys.manifest not in store.objects


def test_any_other_write_failure_exits_6() -> None:
    keys = OutputKeys("prj-u", "run-u")
    uploader, _store, _ = _uploader(fail_put_for={keys.metrics})
    with pytest.raises(RunnerFailure) as raised:
        uploader.put("metrics.json", b"m", "application/json")
    assert raised.value.exit_code is RunnerExit.INFRASTRUCTURE_ERROR
    assert raised.value.detail_code == "UPLOAD_FAILED"
