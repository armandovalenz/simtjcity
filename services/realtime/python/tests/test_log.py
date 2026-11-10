import json

from simtj_realtime.log import (
    PUBLISH_LOG_FIELDS,
    REDACTED,
    build_publish_failure_log_line,
    sanitize_log_value,
)

SUB = "123e4567-e89b-12d3-a456-426614174000"


def test_keeps_declared_fields_in_declared_order() -> None:
    line = build_publish_failure_log_line(
        {"code": "PUBLISH_FAILED", "runId": "run-1", "attempts": 3}
    )
    assert list(json.loads(line)) == ["runId", "code", "attempts"]


def test_unknown_fields_are_dropped() -> None:
    line = build_publish_failure_log_line({"runId": "run-1", "token": "x", "body": "y"})
    assert json.loads(line) == {"runId": "run-1"}


def test_redacts_jwt_email_and_uuid_outside_correlation_id() -> None:
    assert sanitize_log_value("aaa.bbb.ccc", "runId") == REDACTED
    assert sanitize_log_value("me@example.com", "runId") == REDACTED
    assert sanitize_log_value(SUB, "runId") == REDACTED
    assert sanitize_log_value(SUB, "correlationId") == SUB
    assert sanitize_log_value("x" * 300) == "x" * 256


def test_secret_is_redacted_even_in_correlation_id() -> None:
    line = build_publish_failure_log_line({"correlationId": SUB}, secrets=(SUB,))
    assert json.loads(line) == {"correlationId": REDACTED}


def test_field_list_matches_typescript() -> None:
    assert PUBLISH_LOG_FIELDS == (
        "event",
        "runId",
        "eventId",
        "type",
        "sequence",
        "correlationId",
        "code",
        "durationMs",
        "attempts",
    )
