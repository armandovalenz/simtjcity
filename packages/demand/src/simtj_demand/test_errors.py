"""Unit tests for ``errors.py`` (task 2.2)."""

from __future__ import annotations

import pytest
from simtj_contracts import ERROR_CODE_TABLE, MAX_FIELD_ERRORS

from simtj_demand.errors import (
    KNOWN_TOOLS,
    MESSAGES,
    BuilderError,
    BuilderIssue,
    make_issue,
    to_build_failure,
    to_error_envelope,
    top_level_code,
)

CORRELATION_ID = "123e4567-e89b-42d3-a456-426614174000"

# Design "Codes raised by the builder": (code, HTTP status, retryable).
DESIGN_TABLE = [
    ("VALIDATION_ERROR", 400, False),
    ("UNSUPPORTED_SCHEMA_VERSION", 400, False),
    ("OD_BUS_NOT_ALLOWED", 400, False),
    ("ZONE_SET_NOT_READY", 409, False),
    ("ZONE_SET_NETWORK_MISMATCH", 409, False),
    ("NETWORK_NOT_READY", 409, True),
    ("ZONE_SET_CHECKSUM_MISMATCH", 500, False),
    ("NETWORK_CHECKSUM_MISMATCH", 500, False),
    ("DEMAND_TRIP_CAP_EXCEEDED", 400, False),
    ("DEMAND_EMPTY", 422, False),
    ("DEMAND_BUILD_TIMEOUT", 504, True),
    ("DEMAND_TOOL_FAILED", 500, False),
    ("NETWORK_PARSE_FAILED", 500, False),
    ("DEMAND_UNROUTABLE_THRESHOLD", 422, False),
    ("DEMAND_PERSIST_FAILED", 503, True),
    ("INTERNAL_ERROR", 500, False),
]


@pytest.mark.parametrize(("code", "http", "retryable"), DESIGN_TABLE)
def test_design_table_agrees_with_error_code_table(code: str, http: int, retryable: bool) -> None:
    assert ERROR_CODE_TABLE[code]["http"] == http
    assert ERROR_CODE_TABLE[code]["retryable"] is retryable
    err = BuilderError(code)
    assert err.http_status == http
    assert err.retryable is retryable
    assert code in MESSAGES


def bus(path: str) -> BuilderIssue:
    return make_issue("OD_BUS_NOT_ALLOWED", path)


def other(path: str, code: str = "OUT_OF_RANGE") -> BuilderIssue:
    return make_issue(code, path)


def test_top_level_code_all_bus() -> None:
    issues = [bus("/odMatrix/0/vehicleClass"), bus("/odMatrix/2/vehicleClass")]
    assert top_level_code(issues, layer_code="VALIDATION_ERROR") == "OD_BUS_NOT_ALLOWED"


def test_top_level_code_mixed_is_validation_error() -> None:
    issues = [bus("/odMatrix/0/vehicleClass"), other("/odMatrix/1/vehiclesPerHour")]
    assert top_level_code(issues, layer_code="VALIDATION_ERROR") == "VALIDATION_ERROR"
    assert top_level_code(issues, layer_code="OD_UNKNOWN_ZONE") == "VALIDATION_ERROR"


def test_top_level_code_bus_free_uses_layer_code() -> None:
    issues = [other("/seed")]
    assert top_level_code(issues, layer_code="VALIDATION_ERROR") == "VALIDATION_ERROR"
    assert (
        top_level_code(issues, layer_code="UNSUPPORTED_SCHEMA_VERSION")
        == "UNSUPPORTED_SCHEMA_VERSION"
    )


def test_top_level_code_rejects_empty_issues() -> None:
    with pytest.raises(ValueError, match="non-empty"):
        top_level_code([], layer_code="VALIDATION_ERROR")


def test_issues_are_sorted_by_path_then_code() -> None:
    err = BuilderError(
        "VALIDATION_ERROR",
        [other("/b"), other("/a", "REQUIRED"), other("/a", "INVALID_TYPE")],
    )
    assert [(i.path, i.code) for i in err.issues] == [
        ("/a", "INVALID_TYPE"),
        ("/a", "REQUIRED"),
        ("/b", "OUT_OF_RANGE"),
    ]


def test_truncation_keeps_the_precomputed_top_level_code() -> None:
    issues = [bus("/odMatrix/0/vehicleClass")] + [
        other(f"/odMatrix/{i}/vehiclesPerHour") for i in range(1, MAX_FIELD_ERRORS + 20)
    ]
    code = top_level_code(issues, layer_code="VALIDATION_ERROR")
    assert code == "VALIDATION_ERROR"
    err = BuilderError(code, issues)
    assert len(err.issues) == MAX_FIELD_ERRORS
    assert err.code == "VALIDATION_ERROR"
    # The bus cell sorts early here, so it survives truncation.
    assert any(i.code == "OD_BUS_NOT_ALLOWED" for i in err.issues)


def test_envelope_has_no_demand_revision_id_and_table_retryable() -> None:
    err = BuilderError("NETWORK_NOT_READY")
    envelope = to_error_envelope(err, CORRELATION_ID)
    wire = envelope.model_dump(by_alias=True, exclude_unset=True, mode="json")
    assert wire["code"] == "NETWORK_NOT_READY"
    assert wire["retryable"] is True
    assert wire["correlationId"] == CORRELATION_ID
    assert "demandRevisionId" not in wire
    assert "fieldErrors" not in wire


def test_envelope_carries_field_errors() -> None:
    err = BuilderError("OD_BUS_NOT_ALLOWED", [bus("/odMatrix/0/vehicleClass")])
    wire = to_error_envelope(err, CORRELATION_ID).model_dump(
        by_alias=True, exclude_unset=True, mode="json"
    )
    assert [(f["path"], f["code"]) for f in wire["fieldErrors"]] == [
        ("/odMatrix/0/vehicleClass", "OD_BUS_NOT_ALLOWED")
    ]


def test_build_failure_shape() -> None:
    err = BuilderError(
        "DEMAND_UNROUTABLE_THRESHOLD",
        details={"totalTrips": 10, "byVehicleClass": {"passenger": 10}},
    )
    failure = to_build_failure(err)
    assert failure == {
        "code": "DEMAND_UNROUTABLE_THRESHOLD",
        "message": MESSAGES["DEMAND_UNROUTABLE_THRESHOLD"],
        "retryable": False,
        "details": {"totalTrips": 10, "byVehicleClass": {"passenger": 10}},
    }
    assert "details" not in to_build_failure(BuilderError("DEMAND_EMPTY"))


def test_unknown_code_is_rejected() -> None:
    with pytest.raises(ValueError):
        BuilderError("NOT_A_CODE")
    with pytest.raises(ValueError):
        BuilderIssue(code="NOT_A_CODE", path=None, message="x")


PLANTED = "PLANTED-SECRET-TOKEN /tmp/leak Traceback"


@pytest.mark.parametrize("tool", [*sorted(KNOWN_TOOLS), PLANTED])
def test_message_never_contains_planted_tool_output(tool: str) -> None:
    err = BuilderError("DEMAND_TOOL_FAILED", details={"tool": tool})
    envelope = to_error_envelope(err, CORRELATION_ID)
    failure = to_build_failure(err)
    assert PLANTED not in err.message
    assert PLANTED not in envelope.message
    assert PLANTED not in failure["message"]
    assert PLANTED not in str(err)


def test_tool_failed_message_names_only_the_tool() -> None:
    err = BuilderError("DEMAND_TOOL_FAILED", details={"tool": "od2trips"})
    assert err.message == "The SUMO tool od2trips failed while building the demand."
