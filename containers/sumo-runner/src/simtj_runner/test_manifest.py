"""Result manifest, failure report and unroutable-trips document (tasks 16.5, 16.6; Property
12)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES, ResultManifest, compute_run_fingerprint, parse_contract
from simtj_contracts._generated.constants import MAX_REASON_IDS, MAX_SEED
from simtj_demand.routability import ClassCounts

from simtj_runner.demand import RunRoutability
from simtj_runner.errors import RunnerFailure, sumo_failure, validation_failure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.manifest import (
    ManifestError,
    OutputKeys,
    StageTimingsData,
    VehicleCountsData,
    build_failure_report,
    build_result_manifest,
    fingerprint_of,
    manifest_bytes,
    unroutable_trips_bytes,
)

PROJECT = "prj-man"
RUN = "run-man"
HEX = st.text(st.sampled_from("0123456789abcdef"), min_size=64, max_size=64)


def _inputs(seed: int = 42, duration: int = 3600, run_id: str = RUN) -> Any:
    def artifact(role: str, name: str) -> dict[str, str]:
        return {
            "role": role,
            "s3Key": f"projects/{PROJECT}/{name}",
            "checksum": "sha256:" + "a" * 64,
        }

    document = {
        "schemaVersion": "1.0.0",
        "runId": run_id,
        "projectId": PROJECT,
        "scenarioId": "scn-man",
        "scenarioVersionId": "v000002",
        "networkRevisionId": "net-man",
        "demandRevisionId": "demand-man",
        "interventionsChecksum": "sha256:" + "b" * 64,
        "seed": seed,
        "durationSeconds": duration,
        "maxRuntimeSeconds": 600,
        "maxUnroutableFraction": "0.05",
        "telemetry": False,
        "outputPrefix": f"projects/{PROJECT}/runs/{run_id}/outputs/",
        "correlationId": "11111111-2222-3333-4444-555555555555",
        "createdAt": "2026-01-01T00:00:00.000Z",
        "artifacts": [
            artifact("network", "network.net.xml"),
            artifact("networkManifest", "net-manifest.json"),
            artifact("roads", "roads.geojson"),
            artifact("patchSet", "interventions.json"),
            artifact("demandManifest", "demand-manifest.json"),
            artifact("vtypes", "vtypes.add.xml"),
            artifact("routes", "routes.rou.xml"),
        ],
    }
    result = parse_contract("RunInputManifest", document)
    assert result.ok, result.issues
    return result.value


def _routability(per_class: list[tuple[int, int]]) -> RunRoutability:
    by_class = {
        c: ClassCounts(routed + bad, routed, bad)
        for c, (routed, bad) in zip(VEHICLE_CLASSES, per_class, strict=True)
    }
    return RunRoutability(
        sum(c.requested_trips for c in by_class.values()),
        sum(c.routed_trips for c in by_class.values()),
        sum(c.unroutable_trips for c in by_class.values()),
        by_class,
        (),
    )


def _build(
    inputs: Any,
    *,
    chunks: int = 2,
    per_class: list[tuple[int, int]] | None = None,
    sumo_version: str = "1.28.0",
    config_checksum: str = "sha256:" + "c" * 64,
    unroutable_key: str | None = None,
    trajectory_chunks: list[tuple[int, int]] | None = None,
    edge_metrics_key: str | None = None,
    signal_windows: list[tuple[int, int]] | None = None,
    input_summary: tuple[int, int] | None = None,
) -> Any:
    keys = OutputKeys(PROJECT, inputs.run_id)
    checksums = {keys.metrics: "sha256:" + "1" * 64}
    signal_chunks = None
    if signal_windows is not None:
        signal_chunks = [(keys.signal(k + 1), a, b) for k, (a, b) in enumerate(signal_windows)]
        for key, _start, _end in signal_chunks:
            checksums[key] = "sha256:" + "5" * 64
    if edge_metrics_key is not None:
        checksums[edge_metrics_key] = "sha256:" + "4" * 64
    for index in range(1, chunks + 1):
        checksums[keys.trajectory(index)] = "sha256:" + f"{index:064x}"
    map_key = keys.output("candidate-id-map.json")
    checksums[map_key] = "sha256:" + "2" * 64
    return build_result_manifest(
        inputs=inputs,
        sumo_version=sumo_version,
        sumo_config_checksum=config_checksum,
        keys=keys,
        chunk_count=chunks,
        candidate_id_map_key=map_key,
        unroutable_trips_key=unroutable_key,
        artifact_checksums=checksums,
        routability=_routability(per_class or [(5, 1)] + [(0, 0)] * 7),
        counts=VehicleCountsData(
            inserted=6, arrived=5, running=1, waiting=0, arrived_transit_buses=0
        ),
        teleports=0,
        timings=StageTimingsData(1.5, 2.25, 30.0, 0.5),
        trajectory_chunks=trajectory_chunks,
        edge_metrics_key=edge_metrics_key,
        signal_chunks=signal_chunks,
        input_summary=input_summary,
    )


# --- keys ----------------------------------------------------------------------------------


def test_output_keys_come_from_the_key_builder() -> None:
    keys = OutputKeys(PROJECT, RUN)
    assert keys.prefix == "projects/prj-man/runs/run-man/outputs/"
    assert keys.manifest == keys.prefix + "manifest.json"
    assert keys.metrics == keys.prefix + "metrics.json"
    assert keys.trajectory(3) == keys.prefix + "trajectories-0003.json.gz"
    assert keys.output("tripinfo.xml.gz") == keys.prefix + "tripinfo.xml.gz"
    for reserved in ("manifest.json", "metrics.json", "trajectories-0001.json.gz"):
        with pytest.raises(Exception):  # noqa: B017, PT011 - KeyBuilderError
            keys.output(reserved)


# --- 16.5 examples -------------------------------------------------------------------------


def test_the_manifest_carries_every_field_of_13_4() -> None:
    inputs = _inputs()
    manifest = _build(
        inputs, unroutable_key=OutputKeys(PROJECT, RUN).output("unroutable-trips.json")
    )
    wire = json.loads(manifest_bytes(manifest))
    assert wire["status"] == "SUCCEEDED" and wire["labels"] == ["SIMULATED", "SYNTHETIC_DEMAND"]
    assert wire["scenarioVersionId"] == "v000002" and "versionId" not in wire
    assert wire["runFingerprint"] == compute_run_fingerprint(
        {
            "networkRevisionId": "net-man",
            "scenarioVersionId": "v000002",
            "interventionsChecksum": "sha256:" + "b" * 64,
            "demandRevisionId": "demand-man",
            "sumoVersion": "1.28.0",
            "seed": 42,
            "durationSeconds": 3600,
            "sumoConfigChecksum": "sha256:" + "c" * 64,
        }  # fmt: skip
    )
    assert wire["correlationId"] == inputs.correlation_id
    assert wire["trajectoryKeys"] == [
        f"projects/{PROJECT}/runs/{RUN}/outputs/trajectories-000{i}.json.gz" for i in (1, 2)
    ]
    assert wire["unroutableTripsKey"].endswith("unroutable-trips.json")
    assert [a["s3Key"] for a in wire["artifactChecksums"]] == sorted(
        a["s3Key"] for a in wire["artifactChecksums"]
    )
    assert manifest_bytes(manifest).endswith(b"}\n")
    assert manifest_bytes(manifest) == manifest_bytes(
        _build(inputs, unroutable_key=wire["unroutableTripsKey"])
    )


def test_the_fingerprint_changes_with_each_of_its_inputs() -> None:
    base = fingerprint_of(_inputs(), "1.28.0", "sha256:" + "c" * 64)
    assert base == fingerprint_of(_inputs(), "1.28.0", "sha256:" + "c" * 64)
    assert base != fingerprint_of(_inputs(seed=43), "1.28.0", "sha256:" + "c" * 64)
    assert base != fingerprint_of(_inputs(duration=3601), "1.28.0", "sha256:" + "c" * 64)
    assert base != fingerprint_of(_inputs(), "1.28.1", "sha256:" + "c" * 64)
    assert base != fingerprint_of(_inputs(), "1.28.0", "sha256:" + "d" * 64)


def test_a_manifest_without_trajectories_or_with_a_wrong_sum_breaks_the_contract() -> None:
    with pytest.raises(ManifestError, match="ResultManifest"):
        _build(_inputs(), chunks=0)
    bad = _routability([(5, 1)] + [(0, 0)] * 7)
    broken = RunRoutability(99, bad.routed_trips, bad.unroutable_trips, bad.by_vehicle_class, ())
    keys = OutputKeys(PROJECT, RUN)
    with pytest.raises(ManifestError):
        build_result_manifest(
            inputs=_inputs(), sumo_version="1.28.0", sumo_config_checksum="sha256:" + "c" * 64,
            keys=keys, chunk_count=1, candidate_id_map_key=keys.output("candidate-id-map.json"),
            unroutable_trips_key=None,
            artifact_checksums={keys.metrics: "sha256:" + "1" * 64,
                                keys.trajectory(1): "sha256:" + "2" * 64},
            routability=broken, counts=VehicleCountsData(1, 1, 0, 0, 0), teleports=0,
            timings=StageTimingsData(0, 0, 0, 0),
        )  # fmt: skip


def test_a_sumo_version_that_is_not_a_version_is_refused() -> None:
    with pytest.raises(Exception):  # noqa: B017, PT011 - ContractValidationError from the fingerprint
        _build(_inputs(), sumo_version="RECORD_ACTUAL_VERSION")


# --- Property 12 ---------------------------------------------------------------------------


@given(
    seed=st.integers(0, MAX_SEED),
    duration=st.integers(60, 7200),
    suffix=st.from_regex(r"[a-z][a-z0-9-]{0,30}", fullmatch=True),
    version=st.tuples(st.integers(0, 99), st.integers(0, 99), st.integers(0, 99)),
    chunks=st.integers(1, 30),
    per_class=st.lists(
        st.tuples(st.integers(0, 10_000), st.integers(0, 10_000)), min_size=8, max_size=8
    ),
    config=HEX,
    teleports=st.integers(0, 1000),
    timings=st.tuples(*[st.floats(0, 86_400, allow_nan=False)] * 4),
    counts=st.tuples(*[st.integers(0, 10_000)] * 5),
)
def test_property_12_result_manifests_round_trip_through_pydantic(
    seed: int,
    duration: int,
    suffix: str,
    version: tuple[int, int, int],
    chunks: int,
    per_class: list[tuple[int, int]],
    config: str,
    teleports: int,
    timings: tuple[float, float, float, float],
    counts: tuple[int, int, int, int, int],
) -> None:
    """Feature: simulation-lifecycle, Property 12: Result manifests round-trip through Pydantic

    Validates: Requirements 13.1, 13.2, 13.4, 13.6
    """
    run_id = f"run-{suffix}"
    inputs = _inputs(seed, duration, run_id)
    keys = OutputKeys(PROJECT, run_id)
    checksums = {keys.metrics: "sha256:" + config}
    checksums.update({keys.trajectory(i): "sha256:" + f"{i:064x}" for i in range(1, chunks + 1)})
    map_key = keys.output("candidate-id-map.json")
    checksums[map_key] = "sha256:" + config
    manifest = build_result_manifest(
        inputs=inputs,
        sumo_version=".".join(map(str, version)),
        sumo_config_checksum="sha256:" + config,
        keys=keys,
        chunk_count=chunks,
        candidate_id_map_key=map_key,
        unroutable_trips_key=None,
        artifact_checksums=checksums,
        routability=_routability(per_class),
        counts=VehicleCountsData(*counts),
        teleports=teleports,
        timings=StageTimingsData(*timings),
    )
    data = manifest_bytes(manifest)
    wire = json.loads(data)
    assert parse_contract("ResultManifest", wire).ok
    assert wire["status"] == "SUCCEEDED"
    assert {"SIMULATED", "SYNTHETIC_DEMAND"} <= set(wire["labels"])
    for field in (
        "scenarioVersionId", "networkRevisionId", "demandRevisionId", "seed", "durationSeconds",
        "sumoVersion", "sumoConfigChecksum", "runFingerprint", "correlationId", "routability",
        "teleportCount", "vehicleCounts", "stageTimings", "metricsKey", "trajectoryKeys",
        "candidateIdMapKey", "artifactChecksums",
    ):  # fmt: skip
        assert field in wire
    assert wire["routability"]["requestedTrips"] == (
        wire["routability"]["routedTrips"] + wire["routability"]["unroutableTrips"]
    )
    assert "bus" not in wire["routability"]["byVehicleClass"]
    assert wire["runFingerprint"] == fingerprint_of(
        inputs, ".".join(map(str, version)), "sha256:" + config
    )
    assert ResultManifest.model_validate_json(data) == manifest  # Pydantic round trip
    assert manifest_bytes(ResultManifest.model_validate_json(data)) == data


# --- failure report and unroutable trips ---------------------------------------------------


def test_a_failure_report_uses_the_templated_message_only() -> None:
    failure = validation_failure(
        "TRANSIT_UNROUTABLE", routeId="bus-1", opId="op-4", fromStopId="s1", toStopId="s2",
        ids=["s1", "s2"],
    )  # fmt: skip
    wire = json.loads(build_failure_report(RUN, failure))
    assert wire == {
        "schemaVersion": "1.0.0", "runId": RUN, "exitCode": 3, "category": "VALIDATION_FAILED",
        "code": "VALIDATION_ERROR", "detailCode": "TRANSIT_UNROUTABLE", "opId": "op-4",
        "routeId": "bus-1", "ids": ["s1", "s2"],
        "message": "Transit route bus-1 (operation op-4) has no bus path between stops s1 and s2.",
    }  # fmt: skip


def test_the_failure_report_carries_counts_and_bounds_the_ids() -> None:
    failure = validation_failure(
        "UNROUTABLE_OVER_LIMIT", requested=10, routed=7, unroutable=3,
        counts={"requestedTrips": 10, "routedTrips": 7, "unroutableTrips": 3},
        ids=[f"t{i}" for i in range(40)],
    )  # fmt: skip
    wire = json.loads(build_failure_report(RUN, failure))
    assert wire["counts"] == {"requestedTrips": 10, "routedTrips": 7, "unroutableTrips": 3}
    assert wire["code"] == "DEMAND_UNROUTABLE_THRESHOLD" and len(wire["ids"]) == MAX_REASON_IDS


@pytest.mark.parametrize(
    ("exit_code", "category"),
    [(RunnerExit.INPUT_MISSING, "INPUT_MISSING"), (RunnerExit.SUMO_ERROR, "SUMO_ERROR"),
     (RunnerExit.TIMEOUT, "TIMEOUT")],
)  # fmt: skip
def test_failure_report_category_follows_the_exit(exit_code: RunnerExit, category: str) -> None:
    failure = RunnerFailure(exit_code, "WALL_CLOCK_LIMIT")
    wire = json.loads(build_failure_report(RUN, failure))
    assert wire["category"] == category and wire["exitCode"] == int(exit_code)


def test_exit_6_and_exit_0_write_no_report() -> None:
    with pytest.raises(ManifestError, match="no failure report"):
        build_failure_report(
            RUN, RunnerFailure(RunnerExit.INFRASTRUCTURE_ERROR, "WALL_CLOCK_LIMIT")
        )
    assert build_failure_report(RUN, sumo_failure("NO_ARRIVALS"))  # exit 4 does


def test_unroutable_trips_are_sorted_and_validated() -> None:
    wire = json.loads(unroutable_trips_bytes(RUN, ["t9", "t10", "t2"]))
    assert wire["unroutableTripIds"] == ["t10", "t2", "t9"] and wire["runId"] == RUN
    assert unroutable_trips_bytes(RUN, []).endswith(b"]}\n")
    with pytest.raises(ManifestError):
        unroutable_trips_bytes(RUN, ["has a space"])


# --- 3d-sumo-scene 7.1, 7.6, 6.8 -------------------------------------------------------------
def test_the_manifest_lists_signal_chunks_checksums_and_the_input_summary() -> None:
    """Requirement 7.1 and 7.6: keys and ranges aligned by position, one checksum per key."""
    manifest = _build(_inputs(), signal_windows=[(0, 600), (600, 1200)], input_summary=(2, 12))
    wire = json.loads(manifest_bytes(manifest))
    keys = OutputKeys(PROJECT, RUN)
    assert wire["signalStateKeys"] == [keys.signal(1), keys.signal(2)]
    assert wire["signalStateChunks"] == [
        {"chunkIndex": 1, "startSeconds": 0, "endSeconds": 600},
        {"chunkIndex": 2, "startSeconds": 600, "endSeconds": 1200},
    ]
    assert wire["inputSummary"] == {"transitRouteCount": 2, "signalizedJunctionCount": 12}
    listed = {a["s3Key"] for a in wire["artifactChecksums"]}
    assert {keys.signal(1), keys.signal(2)} <= listed


def test_a_network_without_signalized_junctions_records_empty_signal_keys() -> None:
    """Requirement 6.8: ``signalStateKeys`` is ``[]`` (exported, none), not absent, and the
    junction count is 0."""
    wire = json.loads(manifest_bytes(_build(_inputs(), signal_windows=[], input_summary=(0, 0))))
    assert wire["signalStateKeys"] == [] and wire["signalStateChunks"] == []
    assert wire["inputSummary"] == {"transitRouteCount": 0, "signalizedJunctionCount": 0}


def test_a_runner_that_records_nothing_leaves_the_signal_fields_absent() -> None:
    wire = json.loads(manifest_bytes(_build(_inputs())))
    assert "signalStateKeys" not in wire and "inputSummary" not in wire


def test_signal_windows_outside_the_run_break_the_contract() -> None:
    with pytest.raises(ManifestError, match="ResultManifest"):
        _build(_inputs(), signal_windows=[(0, 3601)])  # past durationSeconds 3600
    with pytest.raises(ManifestError, match="ResultManifest"):
        _build(_inputs(), signal_windows=[(0, 600), (500, 1200)])  # overlapping
