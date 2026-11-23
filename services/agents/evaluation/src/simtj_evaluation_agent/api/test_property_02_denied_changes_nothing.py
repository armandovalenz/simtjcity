"""Feature: ai-evaluation-agent, Property 2: Denied evaluation requests change nothing.
Validates: Requirements 17.2, 17.3, 17.9, 1.5
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.api.comparison_client import Ok
from simtj_evaluation_agent.contracts import PERMISSION_MATRIX, ROLES
from simtj_evaluation_agent.testing.harness import (
    COMPARISON_ID,
    PROJECT_ID,
    SUB,
    ApiWorld,
    create_body,
)


def _denied_cases(role: str, pair: bool) -> bool:
    matrix = PERMISSION_MATRIX[role]
    return matrix["evaluation.request"] == "DENY" or (
        pair and matrix["comparison.create"] == "DENY"
    )


@given(
    role=st.sampled_from(ROLES),
    pair=st.booleans(),
    hidden=st.sampled_from(("none", "non-member", "deleting", "absent")),
    key=st.text(alphabet="abcdef0123456789", min_size=16, max_size=32),
)
def test_property_2_denied_requests_change_nothing(
    role: str, pair: bool, hidden: str, key: str
) -> None:
    hidden_from_caller = hidden in ("deleting", "absent") or (
        hidden == "non-member" and role != "simtj-admin"
    )
    if not (_denied_cases(role, pair) or hidden_from_caller):
        return  # an allowed request: not this property
    world = ApiWorld()
    if hidden == "non-member":
        world.store.remove_member(PROJECT_ID, SUB)
    elif hidden == "deleting":
        world.store.set_deleting(PROJECT_ID)
    elif hidden == "absent":
        world.store._items.pop(("PROJECT#" + PROJECT_ID, "META"))
    world.script(Ok(COMPARISON_ID))
    body = (
        {
            "baselineRunId": "run-baseline0",
            "comparisonRunIds": ["run-candidate0"],
            "locale": "en-US",
        }
        if pair
        else create_body()
    )
    before = world.store.snapshot()
    status, response = world.post(body, groups=[role], idempotency_key=key)
    assert status in (403, 404)
    assert response["code"] in ("FORBIDDEN", "NOT_FOUND")
    assert world.store.snapshot() == before  # no item, no idempotency record
    assert world.artifacts.writes == [] and world.artifacts.deletes == []
    assert world.worker.events == []
    assert world.comparisons.calls == []  # 17.3: no Comparison_Service call for a denied caller
