"""Unit tests for ``access.py`` (Requirements 1.4, 1.11, 15.4)."""

import pytest

from simtj_planning_agent.access import (
    PLANNING_PERMISSION,
    caller_role,
    decide_access,
    forbidden_envelope,
    not_found_envelope,
)

CID = "11111111-1111-4111-8111-111111111111"
CID2 = "22222222-2222-4222-8222-222222222222"


def test_admin_on_existing_project_is_allowed() -> None:
    out = decide_access("simtj-admin", PLANNING_PERMISSION, False, True)
    assert out.allowed and out.status is None and out.code is None


def test_scenario_admin_member_is_allowed() -> None:
    assert decide_access("simtj-scenario-admin", PLANNING_PERMISSION, True, True).allowed


@pytest.mark.parametrize("role", [None, "simtj-superuser", "admin"])
def test_null_or_foreign_role_is_forbidden(role: str | None) -> None:
    out = decide_access(role, PLANNING_PERMISSION, True, True)
    assert (out.allowed, out.status, out.code) == (False, 403, "FORBIDDEN")


@pytest.mark.parametrize("deleting_or_missing", [False])
def test_admin_on_missing_or_deleting_project_is_not_found(deleting_or_missing: bool) -> None:
    out = decide_access("simtj-admin", PLANNING_PERMISSION, False, deleting_or_missing)
    assert (out.allowed, out.status, out.code) == (False, 404, "NOT_FOUND")


def test_scenario_runner_member_is_forbidden() -> None:
    out = decide_access("simtj-scenario-runner", PLANNING_PERMISSION, True, True)
    assert (out.status, out.code) == (403, "FORBIDDEN")


def test_scenario_admin_non_member_is_not_found() -> None:
    out = decide_access("simtj-scenario-admin", PLANNING_PERMISSION, False, True)
    assert (out.status, out.code) == (404, "NOT_FOUND")


def test_caller_role_reads_only_cognito_groups() -> None:
    claims = {"cognito:groups": ["simtj-player", "simtj-scenario-admin", "other"], "role": "x"}
    assert caller_role(claims) == "simtj-scenario-admin"
    assert caller_role({"role": "simtj-admin"}) is None
    assert caller_role({"cognito:groups": "simtj-admin"}) == "simtj-admin"
    assert caller_role({"cognito:groups": 7}) is None


def test_not_found_bodies_differ_only_in_correlation_id() -> None:
    a = not_found_envelope(CID).model_dump(by_alias=True, exclude_none=True)
    b = not_found_envelope(CID2).model_dump(by_alias=True, exclude_none=True)
    assert a.pop("correlationId") == CID and b.pop("correlationId") == CID2
    assert a == b
    assert a["code"] == "NOT_FOUND" and a["retryable"] is False


def test_forbidden_envelope_code() -> None:
    assert forbidden_envelope(CID).code == "FORBIDDEN"
