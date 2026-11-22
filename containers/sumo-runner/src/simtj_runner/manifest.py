"""Result manifest and runner failure report (design "Result manifest and upload", Requirement
13, task 16.5).

``build_result_manifest`` is pure and validated with ``parse_contract``; the file is
``canonical_json + "\\n"``. The manifest is the authoritative record of a finished run: it lists
every uploaded object with its checksum (the manifest itself is checked through
``resultManifestChecksum``), carries the run fingerprint from the Python Fingerprint_Function,
and is labelled ``SIMULATED`` and ``SYNTHETIC_DEMAND``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from simtj_contracts import (
    VEHICLE_CLASSES,
    compute_run_fingerprint,
    parse_contract,
    run_metrics_key,
    run_output_key,
    run_result_manifest_key,
    run_trajectory_key,
    signal_state_chunk_key,
)
from simtj_contracts._generated.constants import MAX_REASON_IDS
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_runner.demand import RunRoutability
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import CATEGORY_BY_EXIT, REPORTED_EXITS

SCHEMA_VERSION: Final[str] = "1.0.0"
LABELS: Final[tuple[str, str]] = ("SIMULATED", "SYNTHETIC_DEMAND")


class ManifestError(ValueError):
    """A document does not satisfy its contract: a builder defect, never a user error."""


@dataclass(frozen=True)
class OutputKeys:
    """Every key under one run's Output_Prefix, from the Key_Builder."""

    project_id: str
    run_id: str

    @property
    def prefix(self) -> str:
        return run_result_manifest_key(project_id=self.project_id, run_id=self.run_id).removesuffix(
            "manifest.json"
        )

    @property
    def metrics(self) -> str:
        return run_metrics_key(project_id=self.project_id, run_id=self.run_id)

    @property
    def manifest(self) -> str:
        return run_result_manifest_key(project_id=self.project_id, run_id=self.run_id)

    def trajectory(self, chunk_index: int) -> str:
        return run_trajectory_key(
            project_id=self.project_id, run_id=self.run_id, chunk_index=chunk_index
        )

    def signal(self, chunk_index: int) -> str:
        return signal_state_chunk_key(
            project_id=self.project_id, run_id=self.run_id, chunk_index=chunk_index
        )

    def output(self, name: str) -> str:
        return run_output_key(project_id=self.project_id, run_id=self.run_id, name=name)


@dataclass(frozen=True)
class VehicleCountsData:
    inserted: int
    arrived: int
    running: int
    waiting: int
    arrived_transit_buses: int


@dataclass(frozen=True)
class StageTimingsData:
    patch_apply_seconds: float
    reroute_seconds: float
    simulation_seconds: float
    upload_seconds: float


def _document(model_name: str, document: dict[str, Any]) -> Any:
    result = parse_contract(model_name, document)
    if not result.ok:
        raise ManifestError(f"{model_name} does not satisfy its contract")
    return result.value


def fingerprint_of(inputs: Any, sumo_version: str, sumo_config_checksum: str) -> str:
    """The run fingerprint over the exact 8 inputs (10.2): the Run_Input_Manifest fields, the
    SUMO version that ran and the checksum of the configuration that ran."""
    return compute_run_fingerprint(
        {
            "networkRevisionId": inputs.network_revision_id,
            "scenarioVersionId": inputs.scenario_version_id,
            "interventionsChecksum": inputs.interventions_checksum,
            "demandRevisionId": inputs.demand_revision_id,
            "sumoVersion": sumo_version,
            "seed": inputs.seed,
            "durationSeconds": inputs.duration_seconds,
            "sumoConfigChecksum": sumo_config_checksum,
        }
    )


def _routability_document(routability: RunRoutability) -> dict[str, Any]:
    return {
        "requestedTrips": routability.requested_trips,
        "routedTrips": routability.routed_trips,
        "unroutableTrips": routability.unroutable_trips,
        "byVehicleClass": {
            vehicle_class: {
                "requestedTrips": routability.by_vehicle_class[vehicle_class].requested_trips,
                "routedTrips": routability.by_vehicle_class[vehicle_class].routed_trips,
                "unroutableTrips": routability.by_vehicle_class[vehicle_class].unroutable_trips,
            }
            for vehicle_class in VEHICLE_CLASSES
        },
    }


def build_result_manifest(
    *,
    inputs: Any,
    sumo_version: str,
    sumo_config_checksum: str,
    keys: OutputKeys,
    chunk_count: int,
    candidate_id_map_key: str,
    unroutable_trips_key: str | None,
    artifact_checksums: Mapping[str, str],
    routability: RunRoutability,
    counts: VehicleCountsData,
    teleports: int,
    timings: StageTimingsData,
    trajectory_chunks: Sequence[tuple[int | float, int | float]] | None = None,
    edge_metrics_key: str | None = None,
    signal_chunks: Sequence[tuple[str, int | float, int | float]] | None = None,
    input_summary: tuple[int, int] | None = None,
) -> Any:
    """The ``ResultManifest`` of a run that reached ``SUCCEEDED`` as far as the runner knows.

    ``inputs`` is the parsed Run_Input_Manifest. ``artifact_checksums`` maps the S3 key of every
    uploaded object except ``manifest.json`` to its checksum (13.3).
    """
    document: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "runId": inputs.run_id,
        "status": "SUCCEEDED",
        "labels": list(LABELS),
        "scenarioVersionId": inputs.scenario_version_id,
        "networkRevisionId": inputs.network_revision_id,
        "demandRevisionId": inputs.demand_revision_id,
        "seed": inputs.seed,
        "durationSeconds": inputs.duration_seconds,
        "sumoVersion": sumo_version,
        "sumoConfigChecksum": sumo_config_checksum,
        "runFingerprint": fingerprint_of(inputs, sumo_version, sumo_config_checksum),
        "correlationId": inputs.correlation_id,
        "routability": _routability_document(routability),
        "teleportCount": teleports,
        "vehicleCounts": {
            "inserted": counts.inserted,
            "arrived": counts.arrived,
            "running": counts.running,
            "waiting": counts.waiting,
            "arrivedTransitBuses": counts.arrived_transit_buses,
        },
        "stageTimings": {
            "patchApplySeconds": timings.patch_apply_seconds,
            "rerouteSeconds": timings.reroute_seconds,
            "simulationSeconds": timings.simulation_seconds,
            "uploadSeconds": timings.upload_seconds,
        },
        "metricsKey": keys.metrics,
        "trajectoryKeys": [keys.trajectory(i) for i in range(1, chunk_count + 1)],
        "candidateIdMapKey": candidate_id_map_key,
        "artifactChecksums": [
            {"s3Key": key, "checksum": checksum}
            for key, checksum in sorted(artifact_checksums.items())
        ],
    }
    if trajectory_chunks is not None:
        # Entry k describes trajectoryKeys[k] and its chunkIndex is k + 1 (DC-32 X-01).
        document["trajectoryChunks"] = [
            {"chunkIndex": k + 1, "startSimTimeSeconds": start, "endSimTimeSeconds": end}
            for k, (start, end) in enumerate(trajectory_chunks)
        ]
    if signal_chunks is not None:
        # ``[]`` means exported with no signalized junction; absent means not recorded (DC-44).
        document["signalStateKeys"] = [key for key, _start, _end in signal_chunks]
        document["signalStateChunks"] = [
            {"chunkIndex": k + 1, "startSeconds": start, "endSeconds": end}
            for k, (_key, start, end) in enumerate(signal_chunks)
        ]
    if input_summary is not None:
        document["inputSummary"] = {
            "transitRouteCount": input_summary[0],
            "signalizedJunctionCount": input_summary[1],
        }
    if edge_metrics_key is not None:
        document["edgeMetricsKey"] = edge_metrics_key
    if unroutable_trips_key is not None:
        document["unroutableTripsKey"] = unroutable_trips_key
    return _document("ResultManifest", document)


def manifest_bytes(manifest: Any) -> bytes:
    """``canonical_json(ResultManifest) + "\\n"``."""
    return (canonical_json(to_wire(manifest)) + "\n").encode("utf-8")


def unroutable_trips_bytes(run_id: str, trip_ids: Sequence[str]) -> bytes:
    """``unroutable-trips.json``: the sorted IDs of the demand trips left out of the run."""
    model = _document(
        "UnroutableTrips",
        {"schemaVersion": SCHEMA_VERSION, "runId": run_id, "unroutableTripIds": sorted(trip_ids)},
    )
    return (canonical_json(to_wire(model)) + "\n").encode("utf-8")


def build_failure_report(run_id: str, failure: RunnerFailure) -> bytes:
    """``runner-failure.json`` for exits 2 to 5, from the failure's templated message only."""
    if failure.exit_code not in REPORTED_EXITS:
        raise ManifestError("this exit code writes no failure report")
    document: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "runId": run_id,
        "exitCode": int(failure.exit_code),
        "category": CATEGORY_BY_EXIT[failure.exit_code],
        "code": failure.code,
        "detailCode": failure.detail_code,
        "message": failure.message,
    }
    if failure.op_id is not None:
        document["opId"] = failure.op_id
    if failure.route_id is not None:
        document["routeId"] = failure.route_id
    if failure.ids:
        document["ids"] = list(failure.ids[:MAX_REASON_IDS])
    if failure.counts is not None:
        document["counts"] = dict(failure.counts)
    model = _document("RunnerFailureReport", document)
    return (canonical_json(to_wire(model)) + "\n").encode("utf-8")
