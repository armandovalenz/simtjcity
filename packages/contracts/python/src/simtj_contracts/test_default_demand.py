"""Default synthetic demand contracts (D-15, DC-43, requirement 29), the Python twin.

Fixture and corpus parity are covered generically by ``test_fixtures`` and the TS corpus round
trip; this file pins the constants, the origin coupling (RF-37), the default profile (RF-38), the
study area status (RF-40) and the idempotency key against the shared fixture.
"""

from __future__ import annotations

import copy
import re
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

import simtj_contracts
from simtj_contracts import (
    ASSUMPTIONS_VERSION_PATTERN,
    DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
    DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT,
    DEFAULT_DEMAND_SEED,
    DEMAND_ORIGINS,
    ERROR_CODE_TABLE,
    SYSTEM_ACTOR_ID,
    DefaultDemand,
    DefaultDemandInputs,
    KeyBuilderError,
    default_demand_idempotency_key,
    parse_contract,
)
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json

V = DEFAULT_DEMAND_ASSUMPTIONS_VERSION
USER = "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b"
SHA = "sha256:" + "a" * 64

ZONE_SET_POINTER: dict[str, Any] = {
    "schemaVersion": "1.0.0",
    "projectId": "prj-001",
    "areaId": "area-001",
    "zoneSetRevisionId": "zones-001",
    "parentZoneSetRevisionId": None,
    "networkRevisionId": "net-001",
    "manifestS3Key": "projects/prj-001/areas/area-001/zone-sets/zones-001/manifest.json",
    "manifestChecksum": SHA,
    "status": "READY",
    "createdBy": USER,
    "createdAt": "2026-01-02T03:04:05.000Z",
}

STUDY_AREA: dict[str, Any] = {
    "schemaVersion": "1.0.0",
    "areaId": "area-001",
    "projectId": "prj-001",
    "name": "Zona Rio",
    "boundary": {
        "type": "Polygon",
        "coordinates": [
            [
                [-117.03, 32.52],
                [-117.01, 32.52],
                [-117.01, 32.53],
                [-117.03, 32.53],
                [-117.03, 32.52],
            ]
        ],
    },
    "bboxWgs84": [-117.03, 32.52, -117.01, 32.53],
    "networkRevisionId": "net-001",
    "boundaryS3Key": "projects/prj-001/areas/area-001/boundary.geojson",
    "status": "READY",
}


def _errors(name: str, value: Any) -> list[tuple[str, str]]:
    result = parse_contract(name, value)
    if result.ok:
        return []
    return [(e.path, e.code) for e in result.issues.field_errors]


def _default_pointer() -> dict[str, Any]:
    return ZONE_SET_POINTER | {
        "origin": "DEFAULT",
        "assumptionsVersion": V,
        "createdBy": SYSTEM_ACTOR_ID,
    }


def test_constants_are_public_and_match_the_approved_values() -> None:
    assert V == "default-demand-1.1.0"
    assert DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT == V  # alias (DC-44 follow-up)
    assert re.fullmatch(
        ASSUMPTIONS_VERSION_PATTERN, "default-demand-1.0.0"
    )  # still a valid version (DC-44)
    assert DEFAULT_DEMAND_SEED == 42
    assert tuple(DEMAND_ORIGINS) == ("DEFAULT", "USER")
    assert SYSTEM_ACTOR_ID == "00000000-0000-0000-0000-000000000000"
    assert re.fullmatch(ASSUMPTIONS_VERSION_PATTERN, V)
    for code in ("DEFAULT_DEMAND_NO_GATEWAYS", "DEFAULT_ZONE_SET_INVALID"):
        assert ERROR_CODE_TABLE[code]["retryable"] is False
    assert simtj_contracts.DEFAULT_DEMAND_STATUSES == ("PENDING", "BUILDING", "READY", "FAILED")


def test_pointer_without_origin_is_a_user_pointer_and_a_default_pointer_parses() -> None:
    assert parse_contract("ZoneSetPointer", ZONE_SET_POINTER).ok
    assert parse_contract("ZoneSetPointer", ZONE_SET_POINTER | {"origin": "USER"}).ok
    assert parse_contract("ZoneSetPointer", _default_pointer()).ok


def test_each_broken_origin_coupling_is_reported_at_its_own_path() -> None:
    no_version = {k: v for k, v in _default_pointer().items() if k != "assumptionsVersion"}
    assert _errors("ZoneSetPointer", no_version) == [("/assumptionsVersion", "INVARIANT_VIOLATED")]
    user_created = _default_pointer() | {"createdBy": USER}
    assert _errors("ZoneSetPointer", user_created) == [("/createdBy", "INVARIANT_VIOLATED")]
    no_origin = {k: v for k, v in _default_pointer().items() if k != "origin"}
    assert _errors("ZoneSetPointer", no_origin) == [("/origin", "INVARIANT_VIOLATED")]
    system_user_origin = ZONE_SET_POINTER | {"createdBy": SYSTEM_ACTOR_ID}
    assert _errors("ZoneSetPointer", system_user_origin) == [("/origin", "INVARIANT_VIOLATED")]
    bad = _default_pointer() | {"assumptionsVersion": "default-demand-1.0"}
    assert _errors("ZoneSetPointer", bad) == [("/assumptionsVersion", "INVALID_FORMAT")]


@given(st.sampled_from(["DEFAULT", "USER", None]), st.booleans(), st.booleans())
def test_origin_coupling_holds_for_every_combination(
    origin: str | None, with_version: bool, system_actor: bool
) -> None:
    """Validates RF-37: valid exactly when the three fields agree."""
    doc = copy.deepcopy(ZONE_SET_POINTER)
    if origin is not None:
        doc["origin"] = origin
    if with_version:
        doc["assumptionsVersion"] = V
    if system_actor:
        doc["createdBy"] = SYSTEM_ACTOR_ID
    is_default = origin == "DEFAULT"
    expected = (is_default == with_version) and (is_default == system_actor)
    assert parse_contract("ZoneSetPointer", doc).ok == expected


def test_study_area_default_demand_is_valid_only_when_ready() -> None:
    ready = {"status": "READY", "assumptionsVersion": V}
    ready |= {"zoneSetRevisionId": "zones-001", "demandRevisionId": "demand-001"}
    assert parse_contract("StudyArea", STUDY_AREA | {"defaultDemand": ready}).ok
    pending = {k: v for k, v in STUDY_AREA.items() if k != "networkRevisionId"} | {
        "status": "PENDING",
        "defaultDemand": {"status": "PENDING", "assumptionsVersion": V},
    }
    assert _errors("StudyArea", pending) == [("/defaultDemand", "INVARIANT_VIOLATED")]
    no_demand = {"status": "READY", "assumptionsVersion": V, "zoneSetRevisionId": "zones-001"}
    assert _errors("StudyArea", STUDY_AREA | {"defaultDemand": no_demand}) == [
        ("/defaultDemand/demandRevisionId", "INVARIANT_VIOLATED")
    ]


def test_default_demand_failure_follows_the_code_table() -> None:
    failed = {
        "status": "FAILED",
        "assumptionsVersion": V,
        "failure": {"code": "DEFAULT_DEMAND_NO_GATEWAYS", "retryable": False},
    }
    result = parse_contract("DefaultDemand", failed)
    assert result.ok and isinstance(result.value, DefaultDemand)
    retryable = failed | {"failure": {"code": "DEFAULT_DEMAND_NO_GATEWAYS", "retryable": True}}
    assert _errors("DefaultDemand", retryable) == [("/failure/retryable", "INVARIANT_VIOLATED")]
    no_failure = {"status": "FAILED", "assumptionsVersion": V}
    assert _errors("DefaultDemand", no_failure) == [("/failure", "INVARIANT_VIOLATED")]


def test_default_demand_inputs_reject_repeats_and_internal_gateways() -> None:
    doc: dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "networkRevisionId": "net-001",
        "zoneSetRevisionId": "zones-001",
        "assumptionsVersion": V,
        "internalZoneId": "zone-internal",
        "gatewayEdges": [
            {"edgeId": "e1", "zoneId": "zone-gw-north-1", "direction": "IN"},
            {"edgeId": "e2", "zoneId": "zone-gw-north-1", "direction": "OUT"},
        ],
    }
    result = parse_contract("DefaultDemandInputs", doc)
    assert result.ok and isinstance(result.value, DefaultDemandInputs)
    repeated = copy.deepcopy(doc)
    repeated["gatewayEdges"][1]["edgeId"] = "e1"
    assert _errors("DefaultDemandInputs", repeated) == [("/gatewayEdges/1/edgeId", "DUPLICATE")]
    internal = copy.deepcopy(doc)
    internal["gatewayEdges"][0]["zoneId"] = "zone-internal"
    assert _errors("DefaultDemandInputs", internal) == [
        ("/gatewayEdges/0/zoneId", "INVARIANT_VIOLATED")
    ]


_KEY_FIXTURE = load_json(
    (FIXTURES_DIR / "idempotency" / "default-demand-key.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("case", _KEY_FIXTURE["valid"])
def test_key_matches_the_shared_fixture(case: dict[str, str]) -> None:
    key = default_demand_idempotency_key(
        network_revision_id=case["networkRevisionId"],
        assumptions_version=case["assumptionsVersion"],
    )
    assert key == case["key"]


@pytest.mark.parametrize("case", _KEY_FIXTURE["invalid"])
def test_key_rejects_the_shared_invalid_cases_naming_the_argument(case: dict[str, str]) -> None:
    with pytest.raises(KeyBuilderError) as raised:
        default_demand_idempotency_key(
            network_revision_id=case["networkRevisionId"],
            assumptions_version=case["assumptionsVersion"],
        )
    assert raised.value.argument == case["argument"]


@given(
    st.from_regex(r"[a-z0-9]{1,12}", fullmatch=True),
    st.tuples(st.integers(0, 99), st.integers(0, 99), st.integers(0, 99)),
)
def test_key_is_the_three_part_template(suffix: str, parts: tuple[int, int, int]) -> None:
    """Validates 29.8 (the Python end of TS Property 61)."""
    version = "default-demand-" + ".".join(str(p) for p in parts)
    key = default_demand_idempotency_key(
        network_revision_id=f"net-{suffix}", assumptions_version=version
    )
    assert key.split(":") == ["default-demand", f"net-{suffix}", version]
