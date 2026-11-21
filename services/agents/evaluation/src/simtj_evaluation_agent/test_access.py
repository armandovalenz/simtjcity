"""Unit tests for ``access.py`` (task 2.6, Requirements 1.5, 17.2, 17.4, 17.6, 17.7)."""

import pytest

from simtj_evaluation_agent.access import (
    caller_role,
    decide_access,
    forbidden_envelope,
    not_found_envelope,
)

CORRELATION_A = "11111111-2222-3333-4444-555555555555"
CORRELATION_B = "aaaaaaaa-2222-3333-4444-555555555555"


@pytest.mark.parametrize("role", [None, "simtj-ghost", "ADMIN", ""])
def test_null_or_unknown_role_is_forbidden(role: str | None) -> None:
    resolved = caller_role({"cognito:groups": [role]}) if role is not None else None
    outcome = decide_access(resolved, "evaluation.view", True, True)
    assert (outcome.allowed, outcome.status, outcome.code) == (False, 403, "FORBIDDEN")


def test_claim_shapes_resolve_the_highest_role() -> None:
    assert caller_role({"cognito:groups": ["simtj-player", "simtj-admin"]}) == "simtj-admin"
    assert caller_role({"cognito:groups": "[simtj-scenario-runner simtj-player]"}) == (
        "simtj-scenario-runner"
    )
    assert caller_role({}) is None
    assert caller_role({"role": "simtj-admin"}) is None  # only cognito:groups counts (1.6)


@pytest.mark.parametrize("exists", [False])
def test_admin_on_missing_or_deleting_project_is_not_found(exists: bool) -> None:
    outcome = decide_access("simtj-admin", "evaluation.request", False, exists)
    assert (outcome.status, outcome.code) == (404, "NOT_FOUND")


def test_scenario_runner_member_matrix_follows_a12() -> None:
    assert decide_access("simtj-scenario-runner", "evaluation.request", True, True).status == 403
    assert decide_access("simtj-scenario-runner", "evaluation.view", True, True).allowed
    assert decide_access("simtj-scenario-runner", "comparison.create", True, True).allowed


def test_scenario_admin_non_member_is_not_found() -> None:
    outcome = decide_access("simtj-scenario-admin", "evaluation.view", False, True)
    assert (outcome.status, outcome.code) == (404, "NOT_FOUND")


def test_not_found_bodies_differ_only_in_correlation_id() -> None:
    a = not_found_envelope(CORRELATION_A).model_dump(by_alias=True)
    b = not_found_envelope(CORRELATION_B).model_dump(by_alias=True)
    assert a.pop("correlationId") != b.pop("correlationId")
    assert a == b and a["code"] == "NOT_FOUND" and a["retryable"] is False


def test_forbidden_envelope_code() -> None:
    assert forbidden_envelope(CORRELATION_A).code == "FORBIDDEN"
