"""Feature: ai-evaluation-agent, Property 29: No content outside SUCCEEDED, and stale requests fail.
Validates: Requirements 9.5, 9.6, 6.6, 9.7
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.api.view import INSUFFICIENT_DATA_MESSAGE
from simtj_evaluation_agent.contracts import (
    ContractIssues,
    to_error_envelope,
    to_wire,
)
from simtj_evaluation_agent.items import evaluation_request_item
from simtj_evaluation_agent.testing.generators import CORRELATION_ID
from simtj_evaluation_agent.testing.harness import (
    COMPARISON_ID,
    PROJECT_ID,
    SUB,
    ApiWorld,
    seed_succeeded,
)

CONTENT_KEYS = ("report", "findings", "narrative", "recommendation", "caveats")


@given(
    status=st.sampled_from(("QUEUED", "RUNNING", "SUCCEEDED", "INSUFFICIENT_DATA", "FAILED")),
    age=st.integers(min_value=0, max_value=900),
)
def test_property_29_no_content_outside_succeeded_and_stale_requests_fail(
    status: str, age: int
) -> None:
    world = ApiWorld()
    created = world.clock.now_iso()
    if status == "SUCCEEDED":
        seed_succeeded(world, "req-kone")
    else:
        item = evaluation_request_item(
            request_id="req-kone",
            project_id=PROJECT_ID,
            comparison_id=None if status == "INSUFFICIENT_DATA" else COMPARISON_ID,
            goal=None,
            locale="en-US",
            status="QUEUED",
            created_at=created,
            created_by=SUB,
            correlation_id=CORRELATION_ID,
            insufficient_runs=(
                ({"runId": "run-kfail", "reason": "RUN_NOT_SUCCEEDED", "status": "FAILED"},)
                if status == "INSUFFICIENT_DATA"
                else None
            ),
        )
        item["status"] = status
        if status == "RUNNING":
            item["startedAt"] = created
        if status == "FAILED":
            item["failure"] = to_wire(
                to_error_envelope(
                    ContractIssues(code="INTERNAL_ERROR", field_errors=()), CORRELATION_ID
                )
            )
            item["finishedAt"] = created
        world.store.seed(item)
    world.clock.advance(seconds=age)
    code, view = world.get("req-kone")
    assert code == 200
    stale = status in ("QUEUED", "RUNNING") and age > 300
    if stale:
        assert view["status"] == "FAILED"  # 9.6
        assert (view["failure"]["code"], view["failure"]["retryable"]) == (
            "SERVICE_UNAVAILABLE",
            True,
        )
        stored = world.store.get_item("EVALREQ#req-kone", "META")
        assert stored is not None and stored["status"] == "FAILED"  # persisted, terminal
    else:
        assert view["status"] == status
    if view["status"] != "SUCCEEDED":
        assert not [k for k in CONTENT_KEYS if k in view]  # 9.5: no partial content
    else:
        assert "report" in view
    if view["status"] == "INSUFFICIENT_DATA":
        assert view["message"] == INSUFFICIENT_DATA_MESSAGE and view["suggestedAction"] == "RERUN"
