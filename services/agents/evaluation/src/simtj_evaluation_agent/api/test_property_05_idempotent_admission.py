"""Feature: ai-evaluation-agent, Property 5: Admission is idempotent per key.
Validates: Requirements 1.9, 1.10
"""

from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import GOAL_METRIC
from simtj_evaluation_agent.testing.harness import ApiWorld, create_body

_KEYS = st.text(alphabet="abcdefghijklmnop0123456789", min_size=16, max_size=64)
_BODIES = st.builds(
    lambda goal, locale: create_body(**({"goal": goal} if goal else {}), locale=locale),
    st.sampled_from((None, *GOAL_METRIC)),
    st.sampled_from(("en-US", "es-MX")),
)


def _request_items(world: ApiWorld) -> list[Any]:
    return [k for k in world.store.snapshot() if k[0].startswith("EVALREQ#")]


@given(key=_KEYS, first=_BODIES, second=_BODIES, repeats=st.integers(min_value=1, max_value=4))
def test_property_5_admission_is_idempotent_per_key(
    key: str, first: dict[str, Any], second: dict[str, Any], repeats: int
) -> None:
    world = ApiWorld()
    status, body = world.post(first, idempotency_key=key)
    assert status == 202
    # Same key, same request: the stored response, one item, one worker invocation (1.9).
    for _ in range(repeats):
        assert world.post(first, idempotency_key=key) == (status, body)
    assert len(_request_items(world)) == 1 and len(world.worker.events) == 1
    snapshot = world.store.snapshot()
    if first != second:
        # Same key, different request: 409 and nothing changes (1.10).
        code, conflict = world.post(second, idempotency_key=key)
        assert (code, conflict["code"], conflict["retryable"]) == (
            409,
            "IDEMPOTENCY_CONFLICT",
            False,
        )
        assert world.store.snapshot() == snapshot and len(world.worker.events) == 1
    # After the 24 h TTL the key is free again (a new request is admitted).
    world.clock.advance(seconds=24 * 60 * 60 + 1)
    code, fresh = world.post(second, idempotency_key=key)
    assert code in (200, 202)
    if code == 202:
        assert fresh["requestId"] != body["requestId"]
