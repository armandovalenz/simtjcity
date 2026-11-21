"""Demand revision manifest builder (design "Manifest", requirements 3.1 to 3.6, 4.2, 4.5, 7).

Pure module. The manifest is built from the exact bytes the pipeline produced, validated against
the ``DemandRevisionManifest`` contract on its wire form, and serialized as canonical JSON. A
validation failure is a builder bug, so it raises ``INTERNAL_ERROR`` and never leaks details.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Any, Protocol

from simtj_contracts import (
    VEHICLE_CLASSES,
    VTYPE_DEFAULTS,
    DemandRequest,
    DemandRevisionManifest,
    demand_manifest_key,
    demand_od_inputs_key,
    demand_routes_key,
    demand_trips_key,
    demand_vtypes_key,
    parse_contract,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_demand import GENERATOR_NAME, __version__
from simtj_demand.allocation import cell_trip_total
from simtj_demand.errors import BuilderError
from simtj_demand.request import apply_default_time_profile
from simtj_demand.routability import RoutabilityReport

SCHEMA_VERSION = "1.0.0"


class _Outputs(Protocol):
    """The byte artifacts of ``pipeline.BuildOutputs`` that the manifest records (3.4)."""

    @property
    def od_inputs(self) -> bytes: ...

    @property
    def vtypes(self) -> bytes: ...

    @property
    def trips(self) -> bytes: ...

    @property
    def routes(self) -> bytes: ...


@dataclass(frozen=True)
class DemandKeys:
    """S3 keys of one demand revision, all from the Key_Builder."""

    od_inputs: str
    vtypes: str
    trips: str
    routes: str
    manifest: str

    @classmethod
    def for_revision(cls, project_id: str, demand_revision_id: str) -> DemandKeys:
        ids = {"project_id": project_id, "demand_revision_id": demand_revision_id}
        return cls(
            od_inputs=demand_od_inputs_key(**ids),
            vtypes=demand_vtypes_key(**ids),
            trips=demand_trips_key(**ids),
            routes=demand_routes_key(**ids),
            manifest=demand_manifest_key(**ids),
        )


def sha256_checksum(data: bytes) -> str:
    return f"sha256:{hashlib.sha256(data).hexdigest()}"


def _od_totals(req: DemandRequest) -> dict[str, int]:
    """Σ Cell_Trip_Total per Vehicle_Class over the applied window; all eight keys (3.3)."""
    window = apply_default_time_profile(req).time_profile.time_window  # type: ignore[union-attr]
    totals = dict.fromkeys(VEHICLE_CLASSES, 0)
    for cell in req.od_matrix:
        totals[cell.vehicle_class] += cell_trip_total(cell.vehicles_per_hour, window)
    return totals


def build_manifest(
    *,
    demand_revision_id: str,
    req: DemandRequest,
    outputs: _Outputs,
    report: RoutabilityReport,
    keys: DemandKeys,
    sumo_version: str,
    fingerprint: str,
    correlation_id: str,
    created_at: str,
    generator_version: str = __version__,
    origin: str = "USER",
    assumptions_version: str | None = None,
    default_profile: dict[str, Any] | None = None,
) -> DemandRevisionManifest:
    """Build the manifest and validate its wire form; a failure raises ``INTERNAL_ERROR``.

    ``origin`` ``DEFAULT`` adds ``origin``, ``assumptionsVersion``, ``assumptions.defaultProfile``
    (16.11). A ``USER`` manifest is byte-for-byte what it was before D-15.
    """
    profile = to_wire(apply_default_time_profile(req).time_profile)  # type: ignore[arg-type]
    artifacts = [
        ("odInputs", keys.od_inputs, outputs.od_inputs),
        ("vtypes", keys.vtypes, outputs.vtypes),
        ("trips", keys.trips, outputs.trips),
        ("routes", keys.routes, outputs.routes),
    ]
    wire = {
        "schemaVersion": SCHEMA_VERSION,
        "demandRevisionId": demand_revision_id,
        "networkRevisionId": req.network_revision_id,
        "zoneSetRevisionId": req.zone_set_revision_id,
        "generator": {"name": GENERATOR_NAME, "version": generator_version},
        "seed": req.seed,
        "timeWindow": profile["timeWindow"],
        "tripCount": report.routed_trips,
        "artifacts": [
            {
                "role": role,
                "s3Key": key,
                "checksum": sha256_checksum(data),
                "bytes": len(data),
            }
            for role, key, data in artifacts
        ],
        "synthetic": True,
        "dataLabel": "SYNTHETIC_DEMAND",
        "assumptions": {
            "method": "ZONES_OD2TRIPS_DUAROUTER",
            "zoneSetRevisionId": req.zone_set_revision_id,
            "odTotalsByVehicleClass": _od_totals(req),
            "vTypeDefaultsVersion": VTYPE_DEFAULTS["version"],
            "timeProfile": profile,
            "sumoVersion": sumo_version,
        },
        "routability": {
            "requestedTrips": report.requested_trips,
            "routedTrips": report.routed_trips,
            "unroutableTrips": report.unroutable_trips,
            "byVehicleClass": {
                vehicle_class: {
                    "requestedTrips": report.by_vehicle_class[vehicle_class].requested_trips,
                    "routedTrips": report.by_vehicle_class[vehicle_class].routed_trips,
                    "unroutableTrips": report.by_vehicle_class[vehicle_class].unroutable_trips,
                }
                for vehicle_class in VEHICLE_CLASSES
            },
            "unroutableTripIds": list(report.unroutable_trip_ids),
        },
        "provenance": {"correlationId": correlation_id, "inputFingerprint": fingerprint},
        "createdAt": created_at,
    }
    if origin == "DEFAULT":
        if assumptions_version is None or default_profile is None:
            raise BuilderError("INTERNAL_ERROR")
        wire["origin"] = "DEFAULT"
        wire["assumptionsVersion"] = assumptions_version
        wire["assumptions"]["defaultProfile"] = default_profile  # type: ignore[index]
        refuse_unlabelled_default(wire)
    try:
        result = parse_contract("DemandRevisionManifest", wire)
    except (TypeError, ValueError) as exc:
        raise BuilderError("INTERNAL_ERROR") from exc
    if not result.ok or not isinstance(result.value, DemandRevisionManifest):
        raise BuilderError("INTERNAL_ERROR")
    return result.value


def refuse_unlabelled_default(wire: dict[str, Any]) -> None:
    """16.14: a ``DEFAULT`` manifest is synthetic and labelled, or it is not written at all."""
    if wire.get("origin") == "DEFAULT" and (
        wire.get("synthetic") is not True or wire.get("dataLabel") != "SYNTHETIC_DEMAND"
    ):
        raise BuilderError("INTERNAL_ERROR")


def manifest_bytes(manifest: DemandRevisionManifest) -> bytes:
    """``canonical_json(to_wire(manifest)) + b"\\n"``."""
    return canonical_json(to_wire(manifest)).encode("utf-8") + b"\n"
