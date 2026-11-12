"""Unit tests for idempotency and rate decisions (Requirements 1.7, 1.8, 9.1, 9.5)."""

import hashlib
from datetime import UTC, datetime, timedelta, timezone

import pytest

from simtj_planning_agent.api.idempotency import (
    IdemRecord,
    decide_idempotency,
    idempotency_key_valid,
    request_hash,
)
from simtj_planning_agent.api.rate_limit import (
    admission_outcome,
    counter_expires_at,
    counter_key,
)

ROUTE = "POST /projects/{projectId}/ai/planning-requests"
PARAMS = {"projectId": "prj-a"}


@pytest.mark.parametrize(("length", "valid"), [(15, False), (16, True), (128, True), (129, False)])
def test_key_length_boundaries(length: int, valid: bool) -> None:
    assert idempotency_key_valid("k" * length) is valid


def test_missing_key_is_invalid() -> None:
    assert idempotency_key_valid(None) is False


def test_request_hash_is_byte_compatible_with_the_geo_gate() -> None:
    expected = hashlib.sha256(
        b'["POST /projects/{projectId}/ai/planning-requests",[["projectId","prj-a"]]]\n{"a":1}'
    ).hexdigest()
    assert request_hash(ROUTE, PARAMS, b'{"a":1}') == expected


def test_request_hash_is_over_raw_bytes_not_parsed_json() -> None:
    assert request_hash(ROUTE, PARAMS, b'{"a":1,"b":2}') != request_hash(
        ROUTE, PARAMS, b'{"b":2,"a":1}'
    )


def test_request_hash_sorts_path_params() -> None:
    a = request_hash(ROUTE, {"x": "1", "y": "2"}, b"")
    b = request_hash(ROUTE, {"y": "2", "x": "1"}, b"")
    assert a == b


def test_decisions() -> None:
    record = IdemRecord(
        request_hash="h1", status=202, body='{"requestId":"req-1"}', expires_at=1000
    )
    assert decide_idempotency(None, "h1", 10).kind == "PROCEED"
    replay = decide_idempotency(record, "h1", 10)
    assert (replay.kind, replay.status, replay.body) == ("REPLAY", 202, record.body)
    assert decide_idempotency(record, "h2", 10).kind == "CONFLICT"


def test_expired_record_counts_as_absent_by_one_second() -> None:
    record = IdemRecord(request_hash="h1", status=202, body="{}", expires_at=1000)
    assert decide_idempotency(record, "other", 1000).kind == "CONFLICT"  # still live at expiry
    assert decide_idempotency(record, "other", 1001).kind == "PROCEED"  # expired by one second


def test_counter_key_rolls_over_at_utc_midnight() -> None:
    before = datetime(2026, 11, 1, 23, 59, 59, tzinfo=UTC)
    after = before + timedelta(seconds=1)
    assert counter_key("sub-1", before) == {"PK": "AIRATE#sub-1", "SK": "DAY#2026-11-01"}
    assert counter_key("sub-1", after) == {"PK": "AIRATE#sub-1", "SK": "DAY#2026-11-02"}


def test_counter_key_uses_utc_not_local_offset() -> None:
    local = datetime(2026, 11, 1, 20, 0, tzinfo=timezone(timedelta(hours=-8)))  # 04:00 UTC next day
    assert counter_key("s", local)["SK"] == "DAY#2026-11-02"


def test_counter_ignores_project_and_role_and_expires_in_two_days() -> None:
    now = datetime(2026, 11, 1, 12, 0, tzinfo=UTC)
    assert counter_expires_at(now) == int(now.timestamp()) + 172_800
    assert set(counter_key("s", now)) == {"PK", "SK"}


@pytest.mark.parametrize(
    ("reasons", "outcome"),
    [
        (["ConditionalCheckFailed", None, None, None], "RATE_LIMITED"),
        ([None, None, "ConditionalCheckFailed", None], "IDEMPOTENCY_RECHECK"),
        ([None, None, None, "ConditionalCheckFailed"], "PROJECT_DELETING"),
        ([None, "ConditionalCheckFailed", None, None], "SERVICE_UNAVAILABLE"),
        ([None, None, None, None], "SERVICE_UNAVAILABLE"),
        (["ThrottlingError", None, None, None], "SERVICE_UNAVAILABLE"),
    ],
)
def test_admission_outcome(reasons: list[str | None], outcome: str) -> None:
    assert admission_outcome(reasons) == outcome
