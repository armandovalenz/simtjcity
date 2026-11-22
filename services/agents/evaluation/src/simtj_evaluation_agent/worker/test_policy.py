"""Unit tests for the retry policy and failure envelopes (task 7.3, Requirement 9)."""

import pytest

from simtj_evaluation_agent.worker.policy import (
    FAILED_MESSAGE,
    FAILURE_CATEGORIES,
    AttemptOutcome,
    Fail,
    Persist,
    Retry,
    failure_envelope,
    next_step,
)

CORRELATION_ID = "11111111-2222-3333-4444-555555555555"


def outcomes(*kinds: str) -> list[AttemptOutcome]:
    return [AttemptOutcome(kind) for kind in kinds]


def test_tool_limit_then_an_accepted_output_persists() -> None:
    assert next_step([]) == Retry(1)
    assert next_step(outcomes("TOOL_LIMIT")) == Retry(2)
    assert next_step(outcomes("TOOL_LIMIT", "OUTPUT_ACCEPTED")) == Persist()


def test_first_accepted_output_persists_without_a_second_attempt() -> None:
    assert next_step(outcomes("OUTPUT_ACCEPTED")) == Persist()


def test_two_throttled_attempts_fail_with_a_retryable_service_unavailable() -> None:
    step = next_step(outcomes("THROTTLED", "THROTTLED"))
    assert step == Fail("THROTTLED")
    envelope = failure_envelope(step.category, CORRELATION_ID)
    assert (envelope.code, envelope.retryable, envelope.message) == (
        "SERVICE_UNAVAILABLE",
        True,
        FAILED_MESSAGE,
    )


def test_two_rejected_outputs_fail_with_a_non_retryable_internal_error() -> None:
    step = next_step(outcomes("OUTPUT_REJECTED", "OUTPUT_REJECTED"))
    assert step == Fail("OUTPUT_REJECTED")
    envelope = failure_envelope(step.category, CORRELATION_ID)
    assert (envelope.code, envelope.retryable) == ("INTERNAL_ERROR", False)


@pytest.mark.parametrize("kind", ["EVIDENCE_MISMATCH", "COMPARISON_TOO_LARGE", "VERSION_SKEW"])
def test_inputs_that_would_not_change_are_never_retried(kind: str) -> None:
    assert next_step(outcomes(kind)) == Fail(kind)


def test_at_most_two_attempts_whatever_the_cause() -> None:
    assert next_step(outcomes("ATTEMPT_TIMEOUT", "OUTPUT_REJECTED")) == Fail("OUTPUT_REJECTED")


def test_unknown_category_is_rejected() -> None:
    with pytest.raises(ValueError, match="unknown"):
        failure_envelope("NOT_A_CATEGORY", CORRELATION_ID)
    with pytest.raises(ValueError, match="unknown"):
        next_step(outcomes("NOT_A_CATEGORY"))


def test_every_category_maps_to_a_code_in_the_error_table() -> None:
    for category in FAILURE_CATEGORIES:
        assert failure_envelope(category, CORRELATION_ID).code in (
            "SERVICE_UNAVAILABLE",
            "INTERNAL_ERROR",
        )
