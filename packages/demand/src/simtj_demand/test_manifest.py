import json
from dataclasses import dataclass

import pytest
from simtj_contracts import VEHICLE_CLASSES, DemandRequest
from simtj_contracts.validation import to_wire

from simtj_demand.errors import BuilderError
from simtj_demand.manifest import (
    DemandKeys,
    build_manifest,
    manifest_bytes,
    sha256_checksum,
)
from simtj_demand.routability import ClassCounts, RoutabilityReport

PROJECT = "prj-test"
REVISION = "demand-01abc"
FINGERPRINT = "sha256:" + "ab" * 32
CORRELATION = "123e4567-e89b-42d3-a456-426614174000"


@dataclass(frozen=True)
class Outputs:
    od_inputs: bytes = b"od"
    vtypes: bytes = b"vt"
    trips: bytes = b"trips"
    routes: bytes = b"routes"


def _request() -> DemandRequest:
    return DemandRequest.model_validate(
        {
            "schemaVersion": "1.0.0",
            "projectId": PROJECT,
            "networkRevisionId": "net-fixture",
            "zoneSetRevisionId": "zones-test",
            "seed": 7,
            "trafficInputs": [],
            "odMatrix": [
                {
                    "originZoneId": "a",
                    "destinationZoneId": "b",
                    "vehicleClass": "passenger",
                    "vehiclesPerHour": 100,
                },
                {
                    "originZoneId": "b",
                    "destinationZoneId": "a",
                    "vehicleClass": "truck",
                    "vehiclesPerHour": 10,
                },
            ],
        }
    )


def _report(requested: int = 110, unroutable: int = 0) -> RoutabilityReport:
    by_class = {c: ClassCounts(0, 0, 0) for c in VEHICLE_CLASSES}
    by_class["passenger"] = ClassCounts(100, 100, 0)
    by_class["truck"] = ClassCounts(10, 10 - unroutable, unroutable)
    return RoutabilityReport(
        requested_trips=requested,
        routed_trips=requested - unroutable,
        unroutable_trips=unroutable,
        by_vehicle_class=by_class,
        unroutable_trip_ids=tuple(f"truck_{i}" for i in range(unroutable)),
    )


def _build(report: RoutabilityReport | None = None, **overrides: object):
    kwargs: dict[str, object] = {
        "demand_revision_id": REVISION,
        "req": _request(),
        "outputs": Outputs(),
        "report": report or _report(),
        "keys": DemandKeys.for_revision(PROJECT, REVISION),
        "sumo_version": "1.20.0",
        "fingerprint": FINGERPRINT,
        "correlation_id": CORRELATION,
        "created_at": "2026-01-01T00:00:00.000Z",
    }
    kwargs.update(overrides)
    return build_manifest(**kwargs)  # type: ignore[arg-type]


def test_known_input_gives_known_manifest() -> None:
    wire = to_wire(_build())
    assert wire["demandRevisionId"] == REVISION
    assert wire["generator"] == {"name": "simtj-demand", "version": "0.1.0"}
    assert wire["seed"] == 7
    # Default profile 07:00 to 08:00: 100 vph -> 100 trips, 10 vph -> 10 trips.
    assert wire["timeWindow"] == {"startSeconds": 25200, "endSeconds": 28800}
    assert wire["assumptions"]["odTotalsByVehicleClass"] == {
        "passenger": 100,
        "taxi": 0,
        "motorcycle": 0,
        "delivery": 0,
        "truck": 10,
        "trailer": 0,
        "coach": 0,
        "bicycle": 0,
    }
    assert wire["assumptions"]["method"] == "ZONES_OD2TRIPS_DUAROUTER"
    assert wire["assumptions"]["sumoVersion"] == "1.20.0"
    assert [a["role"] for a in wire["artifacts"]] == ["odInputs", "vtypes", "trips", "routes"]
    assert wire["artifacts"][2] == {
        "role": "trips",
        "s3Key": f"projects/{PROJECT}/demand/{REVISION}/trips.trips.xml",
        "checksum": sha256_checksum(b"trips"),
        "bytes": 5,
    }


def test_od_totals_has_all_eight_keys_and_trip_count_is_routed() -> None:
    manifest = _build(_report(unroutable=2))
    wire = to_wire(manifest)
    assert set(wire["assumptions"]["odTotalsByVehicleClass"]) == set(VEHICLE_CLASSES)
    assert manifest.trip_count == 108
    assert wire["routability"]["unroutableTripIds"] == ["truck_0", "truck_1"]


def test_synthetic_label_is_fixed_and_provenance_present() -> None:
    wire = to_wire(_build())
    assert wire["synthetic"] is True
    assert wire["dataLabel"] == "SYNTHETIC_DEMAND"
    assert wire["provenance"] == {"correlationId": CORRELATION, "inputFingerprint": FINGERPRINT}


def test_invalid_field_raises_internal_error() -> None:
    with pytest.raises(BuilderError) as caught:
        _build(created_at="yesterday")
    assert caught.value.code == "INTERNAL_ERROR"
    assert "yesterday" not in str(caught.value)


def test_unbalanced_report_raises_internal_error() -> None:
    bad = _report()
    bad = RoutabilityReport(
        requested_trips=bad.requested_trips,
        routed_trips=bad.routed_trips - 1,
        unroutable_trips=0,
        by_vehicle_class=bad.by_vehicle_class,
        unroutable_trip_ids=(),
    )
    with pytest.raises(BuilderError) as caught:
        _build(bad)
    assert caught.value.code == "INTERNAL_ERROR"


def test_manifest_bytes_are_canonical_json_with_newline() -> None:
    data = manifest_bytes(_build())
    assert data.endswith(b"}\n")
    assert json.loads(data)["demandRevisionId"] == REVISION
    assert data == manifest_bytes(_build())
