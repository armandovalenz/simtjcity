"""Feature: ai-evaluation-agent, Property 3: A hidden project is indistinguishable from a
missing one.
Validates: Requirements 1.5, 17.7, 20.5
"""

from typing import Any

from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_evaluation_agent.api.handler import GET_ROUTE, LIST_ROUTE, POST_ROUTE
from simtj_evaluation_agent.testing.harness import (
    COMPARISON_ID,
    PROJECT_ID,
    SUB,
    ApiWorld,
    create_body,
    make_event,
    seed_succeeded,
)

HIDDEN = ("absent", "deleting", "non-member", "foreign-request", "foreign-comparison")


def _strip(body: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in body.items() if k != "correlationId"}


@given(
    route=st.sampled_from((POST_ROUTE, GET_ROUTE, LIST_ROUTE)),
    cause=st.sampled_from(HIDDEN),
)
def test_property_3_hidden_and_missing_share_one_404(route: str, cause: str) -> None:
    # A foreign request ID only means something for GET; a foreign comparison only for POST/LIST.
    assume(cause != "foreign-request" or route == GET_ROUTE)
    assume(cause != "foreign-comparison" or route != GET_ROUTE)
    world = ApiWorld()
    seed_succeeded(world, "req-kdone", with_artifact=False)
    request_id, comparison_id = "req-kdone", COMPARISON_ID
    if cause == "absent":
        world.store._items.pop(("PROJECT#" + PROJECT_ID, "META"))
    elif cause == "deleting":
        world.store.set_deleting(PROJECT_ID)
    elif cause == "non-member":
        world.store.remove_member(PROJECT_ID, SUB)
    elif cause == "foreign-request":
        request_id = "req-kmissing"
    else:
        comparison_id = "cmp-kforeign"
        world.store.seed_comparison_pointer(comparison_id, "prj-elsewhere")
    event = make_event(
        route,
        body=create_body(comparisonId=comparison_id) if route == POST_ROUTE else None,
        request_id=request_id,
        query={"comparisonId": comparison_id},
    )
    status, body = world.call(event)
    # The reference is a request for a project and resource that never existed.
    other = ApiWorld()
    other.store._items.clear()
    ref_status, ref_body = other.call(
        make_event(
            route,
            project_id="prj-neverexisted",
            body=create_body(comparisonId=comparison_id) if route == POST_ROUTE else None,
            request_id="req-kmissing",
            query={"comparisonId": comparison_id},
        )
    )
    assert (status, _strip(body)) == (ref_status, _strip(ref_body)) == (404, _strip(ref_body))
    assert body["code"] == "NOT_FOUND"
