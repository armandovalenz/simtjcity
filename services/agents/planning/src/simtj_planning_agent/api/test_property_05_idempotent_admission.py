from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.testing.api_support import body, call, post_event, seeded_world

KEYS = ("idem-key-aaaaaaaaaa", "idem-key-bbbbbbbbbb", "idem-key-cccccccccc")
BODIES = (
    body(),
    body(goal="reduce_stops"),
    body(locale="es-MX", note="Prioriza el transporte público en la avenida."),
)


@given(st.lists(st.tuples(st.sampled_from(KEYS), st.integers(0, len(BODIES) - 1)), max_size=12))
def test_property_5_admission_is_idempotent_per_key(sequence: list[tuple[str, int]]) -> None:
    """Feature: ai-planning-agent, Property 5: Admission is idempotent per key
    Validates: Requirements 1.7, 1.8, 9.3
    """
    world = seeded_world()
    world.limits.value = 500
    first: dict[str, tuple[int, str]] = {}  # key -> (body index, requestId)
    for key, index in sequence:
        status, out = call(world, post_event(BODIES[index], key=key))
        if key not in first:
            assert status == 202
            first[key] = (index, out["requestId"])
        elif first[key][0] == index:
            assert (status, out["requestId"]) == (202, first[key][1])
        else:
            assert (status, out["code"]) == (409, "IDEMPOTENCY_CONFLICT")
    requests = world.store.items_with_prefix("PLANREQ#")
    assert len(requests) == len(first)
    assert {r["requestId"] for r in requests} == {rid for _, rid in first.values()}
    counters = world.store.items_with_prefix("AIRATE#")
    assert sum(c["requestCount"] for c in counters) == len(first)
    assert len(world.worker.events) == len(first)
