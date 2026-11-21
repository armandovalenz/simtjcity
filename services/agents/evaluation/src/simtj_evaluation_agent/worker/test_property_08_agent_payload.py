"""Feature: ai-evaluation-agent, Property 8: The agent payload is exactly the six allowed fields.
Validates: Requirements 1.13
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import GOAL_METRIC, canonical_json
from simtj_evaluation_agent.items import evaluation_request_item
from simtj_evaluation_agent.testing.generators import CORRELATION_ID, CREATED_AT, ids
from simtj_evaluation_agent.testing.harness import WorkerWorld
from simtj_evaluation_agent.worker.invoke import (
    WorkerEvent,
    build_agent_payload,
)

SIX = {"requestId", "correlationId", "projectId", "comparisonId", "goal", "locale"}


@given(
    request_id=ids("req"),
    project_id=ids("prj"),
    comparison_id=ids("cmp"),
    goal=st.sampled_from((None, *GOAL_METRIC)),
    locale=st.sampled_from(("en-US", "es-MX")),
    token=st.text(min_size=8, max_size=40),
)
def test_property_8_payload_is_exactly_the_six_fields(
    request_id: str, project_id: str, comparison_id: str, goal: str | None, locale: str, token: str
) -> None:
    item = evaluation_request_item(
        request_id=request_id,
        project_id=project_id,
        comparison_id=comparison_id,
        goal=goal,
        locale=locale,
        status="QUEUED",
        created_at=CREATED_AT,
        created_by="sub-" + token,
        correlation_id=CORRELATION_ID,
        evaluation_key="a" * 64,
    )
    from simtj_evaluation_agent.items import parse_request_item

    payload = build_agent_payload(parse_request_item(item))
    wire = payload.model_dump(by_alias=True)
    assert set(wire) == SIX
    assert wire == {
        "requestId": request_id,
        "correlationId": CORRELATION_ID,
        "projectId": project_id,
        "comparisonId": comparison_id,
        "goal": goal,
        "locale": locale,
    }
    # No token, subject or prompt text can appear in the serialized payload (EA-1).
    assert token not in canonical_json(wire)
    event = WorkerEvent(request_id=request_id, project_id=project_id, access_token=token)
    assert token not in repr(event)


def test_property_8_the_runtime_receives_only_those_fields_and_the_token_separately() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    world.runtime._script.append(world.ok_response())
    world.run(request_id)
    call = world.runtime.calls[0]
    assert set(call["payload"].model_dump(by_alias=True)) == SIX
    assert call["accessToken"] not in canonical_json(call["payload"].model_dump(by_alias=True))
