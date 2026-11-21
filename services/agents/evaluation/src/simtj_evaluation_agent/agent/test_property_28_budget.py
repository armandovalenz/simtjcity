"""Feature: ai-evaluation-agent, Property 28: The budget stops the loop at the tool and token
limits.
Validates: Requirements 10.1, 10.2
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.agent.budget import BudgetTracker, Continue, Stop
from simtj_evaluation_agent.limits import (
    MAX_TOOL_CALLS,
    MAX_TOTAL_TOKENS,
    RUNTIME_ATTEMPT_DEADLINE_SECONDS,
)

_EVENTS = st.one_of(
    st.just(("tool",)),
    st.tuples(
        st.just("usage"),
        st.integers(min_value=0, max_value=MAX_TOTAL_TOKENS),
        st.integers(min_value=0, max_value=MAX_TOTAL_TOKENS // 2),
    ),
    st.tuples(st.just("tick"), st.integers(min_value=0, max_value=200)),
)


@given(st.lists(_EVENTS, max_size=40))
def test_property_28_budget_stops_at_the_tool_and_token_limits(events: list[tuple]) -> None:
    tracker = BudgetTracker(started_at=0.0)
    tool_calls = tokens = 0
    stopped: str | None = None
    continued_tools = 0
    for event in events:
        if event[0] == "tool":
            result = tracker.on_tool_call()
            if stopped is None and tool_calls >= MAX_TOOL_CALLS:
                stopped = "TOOL_LIMIT"
            if stopped is None:
                tool_calls += 1
                continued_tools += 1
                assert result == Continue()
        elif event[0] == "usage":
            result = tracker.on_usage(event[1], event[2])
            tokens += event[1] + event[2]
            if stopped is None and tokens >= MAX_TOTAL_TOKENS:
                stopped = "TOKEN_LIMIT"
            if stopped is None:
                assert result == Continue()
        else:
            result = tracker.on_tick(float(event[1]))
            if stopped is None and event[1] >= RUNTIME_ATTEMPT_DEADLINE_SECONDS:
                stopped = "ATTEMPT_TIMEOUT"
            if stopped is None:
                assert result == Continue()
        if stopped is not None:
            assert result == Stop(stopped)  # sticky: the first reason stays the reason
    assert continued_tools <= MAX_TOOL_CALLS  # the 7th call is never allowed (10.1)
    assert tracker.remaining_tokens() == max(0, MAX_TOTAL_TOKENS - tokens)
    assert (tracker.stopped is None) == (stopped is None)
    if tracker.stopped == "TOKEN_LIMIT":
        assert tokens >= MAX_TOTAL_TOKENS  # 10.2: stops when the total is reached
