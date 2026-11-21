"""Unit tests for ``effective_view`` and ``to_view`` (task 7.3, Requirements 6.6, 9.5, 9.6)."""

from datetime import UTC, datetime, timedelta

import pytest
from simtj_contracts import fixtures as _fixtures

from simtj_evaluation_agent.api.view import INSUFFICIENT_DATA_MESSAGE, effective_view, to_view
from simtj_evaluation_agent.contracts import load_json, parse_contract
from simtj_evaluation_agent.items import EvaluationRequestItem
from simtj_evaluation_agent.testing.fixtures import FIXTURE_LABEL  # noqa: F401

CREATED = datetime(2026, 10, 30, 20, 0, 0, tzinfo=UTC)
EVALUATION_FIXTURES = _fixtures.FIXTURES_DIR / "evaluation" / "valid"


def item(status: str, **extra: object) -> EvaluationRequestItem:
    base = {
        "requestId": "req-kone",
        "projectId": "prj-demo",
        "comparisonId": "cmp-001",
        "goal": None,
        "locale": "en-US",
        "status": status,
        "createdAt": "2026-10-30T20:00:00.000Z",
        "createdBy": "sub-1",
        "correlationId": "11111111-2222-3333-4444-555555555555",
    }
    return EvaluationRequestItem.model_validate({**base, **extra})


@pytest.mark.parametrize("status", ["QUEUED", "RUNNING"])
@pytest.mark.parametrize(("seconds", "failed"), [(299, False), (300, False), (301, True)])
def test_request_older_than_300_seconds_is_reported_failed(
    status: str, seconds: int, failed: bool
) -> None:
    extra = {"startedAt": "2026-10-30T20:00:00.000Z"} if status == "RUNNING" else {}
    decision = effective_view(item(status, **extra), CREATED + timedelta(seconds=seconds))
    assert (decision.status == "FAILED") is failed
    assert decision.persist_failed is failed
    if failed:
        assert decision.failure is not None
        assert (decision.failure["code"], decision.failure["retryable"]) == (
            "SERVICE_UNAVAILABLE",
            True,
        )


def test_only_succeeded_reads_the_artifact() -> None:
    now = CREATED + timedelta(seconds=1)
    assert effective_view(item("SUCCEEDED"), now).read_artifact is True
    for status in ("QUEUED", "RUNNING", "FAILED", "INSUFFICIENT_DATA"):
        assert effective_view(item(status), now).read_artifact is False


def test_insufficient_data_view_carries_the_exact_message_and_no_report() -> None:
    runs = ({"runId": "run-ka", "reason": "RUN_NOT_SUCCEEDED", "status": "FAILED"},)
    it = item("INSUFFICIENT_DATA", insufficientRuns=runs, suggestedAction="RERUN")
    view = to_view(it, effective_view(it, CREATED))
    assert view.message == INSUFFICIENT_DATA_MESSAGE
    assert INSUFFICIENT_DATA_MESSAGE == (
        "Some runs are missing, failed or unverified. Rerun them and request the evaluation again."
    )
    assert view.suggested_action == "RERUN" and len(view.insufficient_runs) == 1
    wire = view.model_dump(by_alias=True, exclude_unset=True, mode="json")
    assert "report" not in wire and "failure" not in wire


def test_queued_view_has_no_finding_narrative_or_report() -> None:
    it = item("QUEUED")
    wire = to_view(it, effective_view(it, CREATED)).model_dump(
        by_alias=True, exclude_unset=True, mode="json"
    )
    assert wire["status"] == "QUEUED"
    assert not {"report", "failure", "insufficientRuns", "message"} & set(wire)


def test_succeeded_view_embeds_the_validated_report() -> None:
    fixture = load_json((EVALUATION_FIXTURES / "view-succeeded.json").read_bytes())
    report = parse_contract("EvaluationReport", fixture["report"]).value
    it = item("SUCCEEDED", reportId="rep-001", finishedAt="2026-10-30T20:00:05.000Z")
    view = to_view(it, effective_view(it, CREATED), report)
    assert view.report is not None and view.status == "SUCCEEDED"


def test_failed_view_carries_the_stored_envelope() -> None:
    fixture = load_json((EVALUATION_FIXTURES / "view-failed.json").read_bytes())
    it = item("FAILED", failure=fixture["failure"])
    view = to_view(it, effective_view(it, CREATED))
    assert view.failure is not None and view.status == "FAILED"
