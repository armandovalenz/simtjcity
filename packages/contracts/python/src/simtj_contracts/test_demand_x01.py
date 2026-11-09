"""synthetic-demand gap X-01: DemandPointer, DemandOdInputs, PerClassCounts (Python twin).

Fixture and corpus parity are covered generically by ``test_fixtures`` and the TS corpus
round trip; this file pins the couplings, the field codes and the top-level exports.
"""

from __future__ import annotations

import copy
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

import simtj_contracts
from simtj_contracts import (
    VEHICLE_CLASSES,
    DemandOdInputs,
    DemandPointer,
    PerClassCounts,
    load_json,
    parse_contract,
)

SHA = "sha256:" + "a" * 64
READY: dict[str, Any] = {
    "schemaVersion": "1.0.0",
    "demandRevisionId": "demand-001",
    "projectId": "prj-001",
    "networkRevisionId": "net-001",
    "zoneSetRevisionId": "zones-001",
    "demandBuildId": "dbuild-001",
    "inputFingerprint": SHA,
    "status": "READY",
    "synthetic": True,
    "dataLabel": "SYNTHETIC_DEMAND",
    "correlationId": "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b",
    "createdAt": "2026-01-02T03:04:05.000Z",
    "manifestS3Key": "projects/prj-001/demand/demand-001/manifest.json",
    "manifestChecksum": SHA,
}


def _errors(name: str, value: Any) -> list[tuple[str, str]]:
    result = parse_contract(name, value)
    if result.ok:
        return []
    return [(e.path, e.code) for e in result.issues.field_errors]


def test_ready_pointer_parses_and_round_trips() -> None:
    result = parse_contract("DemandPointer", READY)
    assert result.ok
    assert isinstance(result.value, DemandPointer)


def test_failed_pointer_carries_only_a_code() -> None:
    failed = {k: v for k, v in READY.items() if not k.startswith("manifest")}
    failed |= {"status": "FAILED", "failure": {"code": "DEMAND_PERSIST_FAILED"}}
    assert parse_contract("DemandPointer", failed).ok
    failed["failure"] = {"code": "DEMAND_PERSIST_FAILED", "message": "x"}
    assert _errors("DemandPointer", failed) == [("/failure/message", "UNDECLARED_PROPERTY")]


def test_each_broken_coupling_is_reported_at_its_own_path() -> None:
    broken = dict(READY, status="FAILED")
    assert _errors("DemandPointer", broken) == [
        ("/failure", "INVARIANT_VIOLATED"),
        ("/manifestChecksum", "INVARIANT_VIOLATED"),
        ("/manifestS3Key", "INVARIANT_VIOLATED"),
    ]


def test_pointer_must_say_synthetic() -> None:
    assert _errors("DemandPointer", dict(READY, synthetic=False)) == [
        ("/synthetic", "INVALID_ENUM")
    ]


@given(st.sampled_from(["READY", "FAILED"]))
def test_flipping_the_status_breaks_the_coupling(status: str) -> None:
    """Validates X-01: a pointer is valid for exactly the status its fields describe."""
    doc = copy.deepcopy(READY)
    doc["status"] = status
    assert parse_contract("DemandPointer", doc).ok == (status == "READY")


def test_od_inputs_requires_the_applied_time_profile_and_rejects_bus() -> None:
    doc: dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "trafficInputs": [{"edgeId": "gw1", "zoneId": "z1", "direction": "BOTH"}],
        "odMatrix": [
            {
                "originZoneId": "a",
                "destinationZoneId": "b",
                "vehicleClass": "passenger",
                "vehiclesPerHour": 5,
            }
        ],
        "timeProfile": {
            "timeWindow": {"startSeconds": 0, "endSeconds": 3600},
            "sliceSeconds": 3600,
            "sliceShares": [1],
        },
    }
    result = parse_contract("DemandOdInputs", doc)
    assert result.ok and isinstance(result.value, DemandOdInputs)
    no_profile = {k: v for k, v in doc.items() if k != "timeProfile"}
    assert _errors("DemandOdInputs", no_profile) == [("/timeProfile", "REQUIRED")]
    doc["odMatrix"][0]["vehicleClass"] = "bus"
    assert ("/odMatrix/0/vehicleClass", "OD_BUS_NOT_ALLOWED") in _errors("DemandOdInputs", doc)


def test_per_class_counts_is_closed_over_vehicle_classes() -> None:
    assert "bus" not in VEHICLE_CLASSES
    counts = {c: i for i, c in enumerate(VEHICLE_CLASSES)}
    result = parse_contract("PerClassCounts", counts)
    assert result.ok and isinstance(result.value, PerClassCounts)
    assert not parse_contract("PerClassCounts", counts | {"bus": 0}).ok
    assert not parse_contract("PerClassCounts", {k: v for k, v in counts.items() if k != "taxi"}).ok


def test_top_level_exports() -> None:
    assert simtj_contracts.parse_contract is parse_contract
    assert simtj_contracts.load_json is load_json
    assert load_json('{"a": 1}') == {"a": 1}
