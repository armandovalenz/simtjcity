"""Feature: ai-evaluation-agent, Property 1: Evaluation endpoint access follows the
Permission_Matrix.
Validates: Requirements 17.9, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.8, 1.6, 20.6, 20.10
"""

from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts._generated.constants import ROLE_RANK

from simtj_evaluation_agent.api.comparison_client import Ok
from simtj_evaluation_agent.api.handler import GET_ROUTE, LIST_ROUTE, POST_ROUTE
from simtj_evaluation_agent.contracts import PERMISSION_MATRIX, ROLES
from simtj_evaluation_agent.testing.harness import (
    COMPARISON_ID,
    PROJECT_ID,
    SUB,
    ApiWorld,
    create_body,
    make_event,
    seed_succeeded,
)

PERMISSION = {
    POST_ROUTE: "evaluation.request",
    GET_ROUTE: "evaluation.view",
    LIST_ROUTE: "evaluation.view",
}
GROUP_NAMES = (*ROLES, "unrelated-group", "SIMTJ-ADMIN")


def reference_status(groups: list[str], member: bool, project: str, route: str, pair: bool) -> int:
    """An independent model built from PERMISSION_MATRIX (not from ``decide_access``)."""
    known = [g for g in groups if g in ROLES]
    if not known:
        return 403
    role = max(known, key=lambda g: ROLE_RANK[g])
    if project != "present":
        return 404
    if role != "simtj-admin" and not member:
        return 404
    if PERMISSION_MATRIX[role][PERMISSION[route]] == "DENY":
        return 403
    if route == POST_ROUTE and pair and PERMISSION_MATRIX[role]["comparison.create"] == "DENY":
        return 403
    return 202 if route == POST_ROUTE else 200


@given(
    groups=st.lists(st.sampled_from(GROUP_NAMES), max_size=3),
    member=st.booleans(),
    project=st.sampled_from(("present", "absent", "deleting")),
    route=st.sampled_from((POST_ROUTE, GET_ROUTE, LIST_ROUTE)),
    pair=st.booleans(),
    spoof=st.dictionaries(
        st.sampled_from(("x-role", "x-groups", "role", "createdBy", "permission")),
        st.sampled_from(("simtj-admin", "x")),
        max_size=3,
    ),
)
def test_property_1_access_follows_the_permission_matrix(
    groups: list[str], member: bool, project: str, route: str, pair: bool, spoof: dict[str, str]
) -> None:
    world = ApiWorld()
    if not member:
        world.store.remove_member(PROJECT_ID, SUB)
    if project == "absent":
        world.store._items.pop(("PROJECT#" + PROJECT_ID, "META"))
    elif project == "deleting":
        world.store.set_deleting(PROJECT_ID)
    seed_succeeded(world, "req-kdone", with_artifact=False)
    world.script(Ok(COMPARISON_ID))
    body: dict[str, Any] = (
        {
            "baselineRunId": "run-baseline0",
            "comparisonRunIds": ["run-candidate0"],
            "locale": "en-US",
        }
        if pair
        else create_body()
    )
    expected = reference_status(groups, member, project, route, pair)
    before = world.store.snapshot()
    event = make_event(
        route,
        groups=groups,
        body=body if route == POST_ROUTE else None,
        request_id="req-kdone",
        query={"comparisonId": COMPARISON_ID, **spoof},
        extra_headers=spoof,
    )
    status, response = world.call(event)
    if expected == 200 and route == GET_ROUTE:
        # The seeded artifact is absent (with_artifact=False): the access decision still holds,
        # and a SUCCEEDED request without a readable report is 500, never a leak.
        assert status in (200, 500)
        return
    assert status == expected
    if expected in (403, 404):
        assert world.store.snapshot() == before
        assert world.worker.events == [] and world.comparisons.calls == []
        assert response["code"] in ("FORBIDDEN", "NOT_FOUND")
    if expected == 202:
        # createdBy is the token subject, never a header, query or body value (17.8).
        created = world.store.get_item(f"EVALREQ#{response['requestId']}", "META")
        assert created is not None and created["createdBy"] == SUB
