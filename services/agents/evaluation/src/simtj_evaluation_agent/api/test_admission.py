"""Unit tests for request validation, the Evaluation_Key and idempotency (task 3.5)."""

import hashlib
import json
from datetime import UTC, datetime, timedelta
from unittest import mock

import pytest
from simtj_contracts import fixtures as _fixtures

from simtj_evaluation_agent.api import admission
from simtj_evaluation_agent.api.admission import RequestRejection, validate_create_request
from simtj_evaluation_agent.api.evaluation_key import evaluation_key
from simtj_evaluation_agent.api.idempotency import (
    IdempotencyDecision,
    decide_idempotency,
    idempotency_key_valid,
    request_hash,
)
from simtj_evaluation_agent.contracts import (
    MAX_COMPARISON_RUNS,
    MAX_REQUEST_BODY_BYTES,
    CreateEvaluationRequest,
    canonical_json,
    load_json,
    parse_contract,
)

FIXTURES = _fixtures.FIXTURES_DIR / "evaluation"
NOW = datetime(2026, 10, 30, 20, 0, 0, tzinfo=UTC)


def body(**fields: object) -> bytes:
    return json.dumps({"locale": "en-US", **fields}).encode()


def test_happy_path_returns_the_parsed_request_for_both_forms() -> None:
    by_id = validate_create_request(body(comparisonId="cmp-001", goal="reduce_travel_time"))
    assert isinstance(by_id, CreateEvaluationRequest) and by_id.comparison_id == "cmp-001"
    pair = validate_create_request(body(baselineRunId="run-001", comparisonRunIds=["run-002"]))
    assert isinstance(pair, CreateEvaluationRequest)


def test_oversize_body_is_413_before_any_parse() -> None:
    padding = " " * (MAX_REQUEST_BODY_BYTES - len(body(comparisonId="cmp-001")))
    at_limit = body(comparisonId="cmp-001") + padding.encode()
    assert len(at_limit) == MAX_REQUEST_BODY_BYTES
    assert isinstance(validate_create_request(at_limit), CreateEvaluationRequest)
    with mock.patch.object(admission, "load_json") as parse:
        rejection = validate_create_request(at_limit + b" ")
        parse.assert_not_called()
    assert isinstance(rejection, RequestRejection)
    assert (rejection.status, rejection.issues.code) == (413, "PAYLOAD_TOO_LARGE")


def test_pair_form_accepts_one_and_max_candidates_and_rejects_one_more() -> None:
    for count, ok in ((1, True), (MAX_COMPARISON_RUNS, True), (MAX_COMPARISON_RUNS + 1, False)):
        runs = [f"run-k{i}" for i in range(count)]
        result = validate_create_request(body(baselineRunId="run-kb", comparisonRunIds=runs))
        assert isinstance(result, CreateEvaluationRequest) is ok
        if not ok:
            assert result.issues.field_errors[0].path.startswith("/comparisonRunIds")


def test_malformed_json_is_a_validation_error() -> None:
    result = validate_create_request(b"{not json")
    assert isinstance(result, RequestRejection) and result.status == 400


def test_contract_fixtures_agree_with_the_validator() -> None:
    index = load_json((FIXTURES / "index.json").read_bytes())
    for entry in index["valid"]:
        if entry["contract"] == "CreateEvaluationRequest":
            raw = (FIXTURES / entry["file"]).read_bytes()
            assert isinstance(validate_create_request(raw), CreateEvaluationRequest)
    for entry in index["invalid"]:
        if entry["contract"] == "CreateEvaluationRequest":
            result = validate_create_request((FIXTURES / entry["file"]).read_bytes())
            assert isinstance(result, RequestRejection)
            assert [fe.path for fe in result.issues.field_errors] == entry["paths"]
    assert parse_contract("CreateEvaluationRequest", {"locale": "en-US"}).ok is False


def test_evaluation_key_equals_a_hand_computed_sha256() -> None:
    expected = hashlib.sha256(
        canonical_json(
            {
                "projectId": "prj-demo",
                "comparisonId": "cmp-001",
                "goal": None,
                "locale": "en-US",
                "promptVersion": "p1",
                "toolSetVersion": "t1",
            }
        ).encode()
    ).hexdigest()
    assert evaluation_key("prj-demo", "cmp-001", None, "en-US", "p1", "t1") == expected
    assert evaluation_key("prj-demo", "cmp-001", "reduce_stops", "en-US", "p1", "t1") != expected
    assert evaluation_key("prj-demo", "cmp-001", None, "es-MX", "p1", "t1") != expected


@pytest.mark.parametrize(("length", "valid"), [(15, False), (16, True), (128, True), (129, False)])
def test_idempotency_key_length_bounds(length: int, valid: bool) -> None:
    assert idempotency_key_valid("k" * length) is valid
    assert idempotency_key_valid(None) is False


def test_idempotency_decisions() -> None:
    h = request_hash("POST /x", {"projectId": "prj-demo"}, b"{}")
    assert h == request_hash("POST /x", {"projectId": "prj-demo"}, b"{}")
    assert h != request_hash("POST /x", {"projectId": "prj-demo"}, b"{ }")
    record = {"requestHash": h, "expiresAt": (NOW + timedelta(hours=1)).timestamp()}
    assert decide_idempotency(None, h, NOW) is IdempotencyDecision.PROCEED
    assert decide_idempotency(record, h, NOW) is IdempotencyDecision.REPLAY
    assert decide_idempotency(record, "other", NOW) is IdempotencyDecision.CONFLICT


def test_a_record_expired_by_one_second_counts_as_absent() -> None:
    record = {"requestHash": "h", "expiresAt": (NOW - timedelta(seconds=1)).timestamp()}
    assert decide_idempotency(record, "h", NOW) is IdempotencyDecision.PROCEED
    live = {"requestHash": "h", "expiresAt": (NOW + timedelta(seconds=1)).timestamp()}
    assert decide_idempotency(live, "h", NOW) is IdempotencyDecision.REPLAY
