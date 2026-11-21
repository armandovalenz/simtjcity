"""Example tests for request validation (Requirements 1.1, 1.2, 1.3, 14.1)."""

import json

import pytest
from simtj_contracts import ContractIssues, CreatePlanningRequest

from simtj_planning_agent.api.admission import validate_create_request
from simtj_planning_agent.contract_refs import MAX_REQUEST_BODY_BYTES

VALID = {
    "areaId": "area-zona-rio",
    "scenarioId": "scn-base",
    "sourceScenarioVersionId": "v000001",
    "goal": "reduce_travel_time",
    "locale": "es-MX",
}


def _paths(result: object) -> list[tuple[str, str]]:
    assert isinstance(result, ContractIssues)
    return [(fe.path, fe.code) for fe in result.field_errors]


def test_valid_body_is_parsed() -> None:
    result = validate_create_request(json.dumps({**VALID, "note": "menos demora"}))
    assert isinstance(result, CreatePlanningRequest)
    assert result.goal == "reduce_travel_time" and result.locale == "es-MX"
    assert result.scenario_id == "scn-base"


def test_note_of_500_characters_is_valid() -> None:
    assert isinstance(
        validate_create_request(json.dumps({**VALID, "note": "n" * 500})), CreatePlanningRequest
    )


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        ({"goal": "go_faster"}, ("/goal", "INVALID_ENUM")),
        ({"note": "n" * 501}, ("/note", "TOO_LONG")),
        ({"locale": "fr-FR"}, ("/locale", "INVALID_ENUM")),
        ({"unknown": 1}, ("/unknown", "UNDECLARED_PROPERTY")),
    ],
)
def test_invalid_field_reports_its_path(
    change: dict[str, object], expected: tuple[str, str]
) -> None:
    result = validate_create_request(json.dumps({**VALID, **change}))
    assert isinstance(result, ContractIssues) and result.code == "VALIDATION_ERROR"
    assert _paths(result) == [expected]


@pytest.mark.parametrize(
    ("missing", "path"), [("locale", "/locale"), ("scenarioId", "/scenarioId")]
)
def test_missing_required_field(missing: str, path: str) -> None:
    body = {k: v for k, v in VALID.items() if k != missing}
    assert _paths(validate_create_request(json.dumps(body))) == [(path, "REQUIRED")]


def test_not_json_is_a_validation_error() -> None:
    result = validate_create_request(b"{not json")
    assert isinstance(result, ContractIssues) and result.code == "VALIDATION_ERROR"


def test_body_size_boundary() -> None:
    at_limit = b" " * MAX_REQUEST_BODY_BYTES
    over = b" " * (MAX_REQUEST_BODY_BYTES + 1)
    assert validate_create_request(over) == ContractIssues(
        code="PAYLOAD_TOO_LARGE", field_errors=()
    )
    # exactly at the limit is parsed (and rejected as not JSON), not rejected as too large
    result = validate_create_request(at_limit)
    assert isinstance(result, ContractIssues) and result.code == "VALIDATION_ERROR"
