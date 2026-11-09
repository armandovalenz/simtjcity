"""Python side of the geospatial-persistence gaps X-01 to X-06 (DC-25).

Mirrors ``src/api/api-contracts.test.ts``: the generated constants carry the new field codes
and the request body ceiling, and the two Python-only refinements (RF-36, and RF-11/RF-11b on
the new polygon fields) reject what the TypeScript side rejects, at the same paths. Shared
fixtures and the TS-written corpora cover the rest of the parity.
"""

from __future__ import annotations

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts._generated.constants import (
    ERROR_CODES,
    FIELD_ERROR_CODES,
    MAX_REQUEST_BODY_BYTES,
)
from simtj_contracts.validation import parse_contract

SUB = "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b"
BOX = {
    "type": "Polygon",
    "coordinates": [
        [[-117.03, 32.5], [-117.0, 32.5], [-117.0, 32.53], [-117.03, 32.53], [-117.03, 32.5]]
    ],
}


def _field_errors(name: str, document: object) -> list[tuple[str, str]]:
    result = parse_contract(name, document)
    assert result.issues is not None or result.ok
    if result.ok:
        return []
    assert result.issues is not None
    return sorted((fe.path, fe.code) for fe in result.issues.field_errors)


def test_x01_field_codes_and_x04_ceiling_are_generated_constants() -> None:
    for code in (
        "ZONE_TOO_MANY_EDGES",
        "OUTSIDE_FIXTURE_BOUNDARY",
        "AREA_TOO_LARGE",
        "AMBIGUOUS_EMAIL",
    ):
        assert code in FIELD_ERROR_CODES
        assert code not in ERROR_CODES
    assert MAX_REQUEST_BODY_BYTES == 2_097_152


@given(st.booleans(), st.booleans())
def test_rf36_membership_request_needs_exactly_one_identifier(
    with_sub: bool, with_email: bool
) -> None:
    """Property: valid iff exactly one of userSub and email is present (RF-36)."""
    body: dict[str, str] = {}
    if with_sub:
        body["userSub"] = SUB
    if with_email:
        body["email"] = "member@example.com"
    assert parse_contract("CreateMembershipRequest", body).ok is (with_sub != with_email)


def test_rf36_paths() -> None:
    assert _field_errors("CreateMembershipRequest", {}) == [
        ("/email", "INVARIANT_VIOLATED"),
        ("/userSub", "INVARIANT_VIOLATED"),
    ]
    both = {"userSub": SUB, "email": "member@example.com"}
    assert _field_errors("CreateMembershipRequest", both) == [("/email", "INVARIANT_VIOLATED")]


def test_study_area_request_rejects_an_open_ring_at_the_ring() -> None:
    open_ring = {"type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1], [0.5, 0.5]]]}
    body = {"name": "Open", "boundary": open_ring}
    assert _field_errors("CreateStudyAreaRequest", body) == [
        ("/boundary/coordinates/0", "INVARIANT_VIOLATED")
    ]
    assert parse_contract("CreateStudyAreaRequest", {"name": "Box", "boundary": BOX}).ok


def test_fixture_boundary_must_be_a_box() -> None:
    skewed = {"type": "Polygon", "coordinates": [[[0, 0], [2, 0], [1, 1], [0, 1], [0, 0]]]}
    body = {
        "fixtureBoundary": skewed,
        "maxStudyAreaKm2": 4,
        "areaMethod": "WGS84_ELLIPSOID_GEODESIC",
    }
    assert _field_errors("FixtureBoundaryResponse", body) == [
        ("/fixtureBoundary/coordinates/0", "NOT_A_BOX")
    ]
    assert parse_contract("FixtureBoundaryResponse", {**body, "fixtureBoundary": BOX}).ok


def test_scenario_and_allowlist_user_new_fields_are_required() -> None:
    scenario = {
        "schemaVersion": "1.0.0",
        "scenarioId": "scn-001",
        "projectId": "prj-001",
        "areaId": "area-001",
        "name": "Baseline",
        "headVersionId": "v000001",
        "createdAt": "2026-10-31T12:00:00Z",
    }
    assert _field_errors("Scenario", scenario) == [
        ("/createdBy", "REQUIRED"),
        ("/networkRevisionId", "REQUIRED"),
    ]
    user = {
        "userSub": SUB,
        "email": "user@example.com",
        "role": "simtj-player",
        "enabled": True,
        "createdAt": "2026-10-31T12:00:00Z",
    }
    # Path only: Zod reports an omitted enum as INVALID_ENUM, Pydantic as REQUIRED. Existing
    # behavior of every enum field, so the parity tests compare paths, not codes, for it.
    assert [path for path, _ in _field_errors("AllowlistUser", user)] == ["/userStatus"]
