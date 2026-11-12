from datetime import timedelta

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.api.view import effective_view
from simtj_planning_agent.limits import PLANNING_REQUEST_TIMEOUT_SECONDS
from simtj_planning_agent.testing.items import T0, make_item


@given(
    status=st.sampled_from(["QUEUED", "RUNNING", "SUCCEEDED", "FAILED"]),
    created_age=st.integers(0, 2000),
    start_delay=st.integers(0, 2000),
    has_started=st.booleans(),
    now_offset=st.integers(0, 2000),
    locale=st.sampled_from(["en-US", "es-MX"]),
)
def test_property_22_no_content_outside_succeeded_and_stale_requests_fail(
    status: str, created_age: int, start_delay: int, has_started: bool, now_offset: int, locale: str
) -> None:
    """Feature: ai-planning-agent, Property 22: No content outside SUCCEEDED, and stale requests fail

    Validates: Requirements 5.5, 6.6
    """
    created = T0 - timedelta(seconds=created_age)
    started = created + timedelta(seconds=start_delay) if has_started else None
    item = make_item(status, created, started, locale)
    now = T0 + timedelta(seconds=now_offset)
    decision = effective_view(item, now)

    assert decision.read_artifact == (status == "SUCCEEDED")  # nothing else reads content
    if status in ("SUCCEEDED", "FAILED"):
        assert decision.status == status and decision.persist_failed is False
        return
    reference = started if (status == "RUNNING" and started) else created
    stale = (now - reference).total_seconds() > PLANNING_REQUEST_TIMEOUT_SECONDS
    if stale:
        assert decision.status == "FAILED" and decision.persist_failed is True
        assert decision.failure is not None and decision.failure.code == "SERVICE_UNAVAILABLE"
        assert decision.read_artifact is False
    else:
        assert decision.status == status and decision.failure is None
        assert decision.persist_failed is False
