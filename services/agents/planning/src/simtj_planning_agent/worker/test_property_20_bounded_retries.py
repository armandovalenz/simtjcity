from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.testing.worker_support import (
    admitted,
    failure,
    good_candidate,
    model_output,
    response,
    run_worker,
    stored,
)

DEMAND = "demand-fixture-zona-rio-v1"
SERVICE = ("ATTEMPT_TIMEOUT", "THROTTLED", "MODEL_ERROR")
LIMITS = ("TOOL_LIMIT", "TOKEN_LIMIT")
KINDS = (*SERVICE, *LIMITS, "OUTPUT_KEPT", "OUTPUT_REJECTED")


def _step(kind: str, locale: str) -> Any:
    if kind in SERVICE:
        return failure(kind)  # raised by the invoker (no runtime response)
    if kind in LIMITS:
        return response(None, outcome=kind)  # reported by the runtime's Budget_Hook
    candidate = good_candidate(locale, DEMAND, "reduce_travel_time")
    if kind == "OUTPUT_REJECTED":
        candidate["validated"] = True  # removed by the guard (APPROVAL_FLAGS)
    return response(model_output([candidate]))


@given(
    kinds=st.lists(st.sampled_from(KINDS), min_size=2, max_size=2),
    locale=st.sampled_from(["en-US", "es-MX"]),
)
def test_property_20_retries_are_bounded_and_the_final_code_follows_the_last_failure(
    kinds: list[str], locale: str
) -> None:
    """Feature: ai-planning-agent, Property 20: Retries are bounded and the final code follows the last failure
    Validates: Requirements 4.4, 6.2, 6.3, 6.4, 8.3
    """
    world, event = admitted([_step(k, locale) for k in kinds], locale=locale)
    run_worker(world, event)
    item = stored(world, event["requestId"])
    calls = len(world.runtime.payloads)
    assert 1 <= calls <= 2
    assert all(p == world.runtime.payloads[0] for p in world.runtime.payloads)  # 6.3
    assert len(set(world.runtime.sessions)) == calls
    if kinds[0] == "OUTPUT_KEPT":
        assert calls == 1 and item["status"] == "SUCCEEDED"
        return
    assert calls == 2
    if kinds[1] == "OUTPUT_KEPT":
        assert item["status"] == "SUCCEEDED"
        return
    assert item["status"] == "FAILED"
    want = "SERVICE_UNAVAILABLE" if kinds[1] in SERVICE else "INTERNAL_ERROR"
    assert item["failure"]["code"] == want
    assert world.api.store.items_with_prefix("PROPOSAL#") == []
