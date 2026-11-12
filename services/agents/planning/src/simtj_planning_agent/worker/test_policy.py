"""Unit tests for the retry policy and the status view (Requirements 6.2, 6.4, 6.6)."""

from datetime import timedelta

import pytest
from pydantic import MISSING

from simtj_planning_agent.api.view import effective_view, to_view
from simtj_planning_agent.testing.items import CID, T0, make_item
from simtj_planning_agent.worker.policy import (
    AttemptOutcome,
    Fail,
    Persist,
    Retry,
    failure_envelope,
    next_step,
)


def out(category: str, kept: int = 0) -> AttemptOutcome:
    return AttemptOutcome(category, kept)  # type: ignore[arg-type]


def test_no_history_runs_the_first_attempt() -> None:
    assert next_step([]) == Retry()


def test_tool_limit_then_output_with_a_kept_candidate_persists() -> None:
    assert next_step([out("TOOL_LIMIT")]) == Retry()
    assert next_step([out("TOOL_LIMIT"), out("OUTPUT", kept=1)]) == Persist()


def test_two_throttles_fail_with_service_unavailable_and_retryable() -> None:
    step = next_step([out("THROTTLED"), out("THROTTLED")])
    assert step == Fail("THROTTLED") and step.code == "SERVICE_UNAVAILABLE"
    envelope = failure_envelope(step.category, "en-US", CID)
    assert envelope.code == "SERVICE_UNAVAILABLE" and envelope.retryable is True


def test_rejected_output_twice_is_internal_error() -> None:
    step = next_step([out("OUTPUT", 0), out("OUTPUT", 0)])
    assert step == Fail("OUTPUT_REJECTED") and step.code == "INTERNAL_ERROR"


def test_last_failure_decides_the_code() -> None:
    assert next_step([out("OUTPUT", 0), out("ATTEMPT_TIMEOUT")]).code == "SERVICE_UNAVAILABLE"  # type: ignore[union-attr]
    assert next_step([out("MODEL_ERROR"), out("TOKEN_LIMIT")]).code == "INTERNAL_ERROR"  # type: ignore[union-attr]


def test_index_unavailable_is_not_retried() -> None:
    assert next_step([out("INDEX_UNAVAILABLE")]) == Fail("INDEX_UNAVAILABLE")


def test_stranded_artifact_has_no_envelope() -> None:
    with pytest.raises(ValueError):
        failure_envelope("STRANDED_ARTIFACT", "en-US", CID)


@pytest.mark.parametrize("status", ["QUEUED", "RUNNING"])
@pytest.mark.parametrize(("age", "stale"), [(299, False), (300, False), (301, True)])
def test_effective_view_timeout_boundary(status: str, age: int, stale: bool) -> None:
    created = T0 - timedelta(seconds=age)
    item = make_item(status, created, created if status == "RUNNING" else None, "en-US")
    decision = effective_view(item, T0)
    assert (decision.status == "FAILED") is stale
    assert decision.persist_failed is stale
    assert decision.read_artifact is False
    view = to_view(item, decision)
    assert view.status == decision.status
    assert (
        view.failure is not None and getattr(view.failure, "code", None) == "SERVICE_UNAVAILABLE"
    ) is stale


def test_failed_view_carries_the_stored_envelope_and_no_proposal() -> None:
    item = make_item("FAILED", T0 - timedelta(seconds=10), None, "es-MX")
    decision = effective_view(item, T0)
    view = to_view(item, decision)
    assert view.status == "FAILED"
    assert view.failure.message.startswith("El asistente")  # type: ignore[union-attr]
    assert view.proposal is MISSING


def test_failure_categories_come_from_the_contract_and_match_the_literal() -> None:
    """A-06 landed: the categories are the contract constant, and the typing Literal mirrors it."""
    from typing import get_args

    from simtj_planning_agent.contract_refs import PLANNING_FAILURE_CATEGORIES
    from simtj_planning_agent.worker.policy import FAILURE_CATEGORIES, FailureCategory

    assert FAILURE_CATEGORIES is PLANNING_FAILURE_CATEGORIES
    assert set(get_args(FailureCategory.__value__)) == set(PLANNING_FAILURE_CATEGORIES)
