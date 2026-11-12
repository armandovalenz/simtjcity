"""Unit tests for the closed-field logger (task 2.4, Requirement 11.2)."""

import logging

import pytest

from simtj_evaluation_agent.contracts import load_json
from simtj_evaluation_agent.logging import (
    ALLOWED_LOG_FIELDS,
    LOGGER_NAME,
    UnknownLogField,
    configure_third_party_loggers,
    log_event,
)

CORRELATION_ID = "11111111-2222-3333-4444-555555555555"


def test_allowed_fields_are_emitted_as_one_json_line(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger=LOGGER_NAME):
        log_event(
            "evaluation.request.completed",
            requestId="req-001",
            correlationId=CORRELATION_ID,
            status="SUCCEEDED",
            toolCallCounts={"get_comparison_result": 1},
            guardRejectReasons=("PREDICTIVE_CLAIM",),
            attempts=2,
        )
    (line,) = [r.getMessage() for r in caplog.records]
    parsed = load_json(line)
    assert parsed["toolCallCounts"] == {"get_comparison_result": 1}
    assert parsed["guardRejectReasons"] == ["PREDICTIVE_CLAIM"]
    assert set(parsed) <= ALLOWED_LOG_FIELDS


@pytest.mark.parametrize("field", ["narrative", "prompt", "accessToken", "email", "createdBy"])
def test_unknown_field_is_rejected(field: str) -> None:
    with pytest.raises(UnknownLogField):
        log_event("evaluation.request.completed", **{field: "x"})


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("modelId", "These runs are not comparable, so no candidate is ranked."),
        ("failureCategory", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig"),
        ("modelId", "someone@example.com"),
        ("requestId", "not-a-request-id"),
        ("attempts", True),
        ("attempts", -1),
        ("toolCallCounts", {"get_comparison_result": "many"}),
        ("guardRejectReasons", ("free text with spaces",)),
    ],
)
def test_free_text_values_are_rejected(field: str, value: object) -> None:
    with pytest.raises(UnknownLogField):
        log_event("evaluation.request.completed", **{field: value})


def test_rejection_message_does_not_echo_the_value() -> None:
    secret = "someone@example.com"
    with pytest.raises(UnknownLogField) as info:
        log_event("evaluation.request.completed", modelId=secret)
    assert secret not in str(info.value)


def test_production_mode_drops_instead_of_raising(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger=LOGGER_NAME):
        record = log_event("evaluation.request.completed", strict=False, narrative="x", attempts=1)
    assert record == {"event": "evaluation.request.completed", "attempts": 1}


def test_third_party_loggers_are_at_warning_after_configuration() -> None:
    configure_third_party_loggers()
    for name in ("strands", "botocore", "httpx"):
        assert logging.getLogger(name).level == logging.WARNING
