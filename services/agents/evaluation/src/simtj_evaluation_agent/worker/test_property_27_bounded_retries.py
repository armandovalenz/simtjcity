"""Feature: ai-evaluation-agent, Property 27: Retries are bounded and the final code follows
the last failure.
Validates: Requirements 9.2, 9.3, 9.4, 10.3
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.testing.harness import WorkerWorld
from simtj_evaluation_agent.worker.invoke import AgentInvocationResponse

KINDS = (
    "ACCEPTED",
    "REJECTED",
    "ATTEMPT_TIMEOUT",
    "THROTTLED",
    "MODEL_ERROR",
    "TOOL_LIMIT",
    "TOKEN_LIMIT",
    "VERSION_SKEW",
)
SERVICE_UNAVAILABLE = {"ATTEMPT_TIMEOUT", "THROTTLED", "MODEL_ERROR"}
NEVER_RETRIED = {"VERSION_SKEW"}


def _response(world: WorkerWorld, kind: str) -> AgentInvocationResponse:
    if kind == "ACCEPTED":
        return world.ok_response()
    if kind == "REJECTED":
        return world.ok_response(raw_output="this is not JSON")
    if kind == "VERSION_SKEW":
        return world.ok_response(tool_set_version="a-different-toolset")
    return world.ok_response(outcome=kind, raw_output=None)


def reference(kinds: list[str]) -> tuple[str, int, str | None]:
    """Independent model: (final status, calls, final failure kind)."""
    calls = 0
    for kind in kinds:
        calls += 1
        if kind == "ACCEPTED":
            return "SUCCEEDED", calls, None
        if kind in NEVER_RETRIED or calls == 2:
            return "FAILED", calls, "OUTPUT_REJECTED" if kind == "REJECTED" else kind
    raise AssertionError("script too short")


@given(
    first=st.sampled_from(KINDS),
    second=st.sampled_from(KINDS),
)
def test_property_27_retries_are_bounded_and_the_final_code_follows_the_last_failure(
    first: str, second: str
) -> None:
    world = WorkerWorld()
    kinds = [first, second]
    for kind in kinds:
        world.runtime._script.append(_response(world, kind))
    request_id = world.queue()
    world.run(request_id)
    status, calls, final = reference(kinds)
    item = world.item(request_id)
    assert item["status"] == status
    assert len(world.runtime.calls) == calls <= 2  # at most two attempts, never more (9.2)
    if calls == 2:  # the retry gets identical inputs and a fresh session (9.3)
        a, b = world.runtime.calls
        assert a["payload"] == b["payload"] and a["sessionId"] != b["sessionId"]
        assert a["accessToken"] == b["accessToken"]
        assert a["sessionId"].endswith("::attempt-1") and b["sessionId"].endswith("::attempt-2")
    if status == "SUCCEEDED":
        assert len(world.artifacts.writes) == 1  # the first accepted output persists
        return
    assert item["failureCategory"] == final
    expected_code = "SERVICE_UNAVAILABLE" if final in SERVICE_UNAVAILABLE else "INTERNAL_ERROR"
    assert item["failure"]["code"] == expected_code
    assert item["failure"]["retryable"] is (expected_code == "SERVICE_UNAVAILABLE")
    assert world.artifacts.writes == []  # a failed request writes no report
