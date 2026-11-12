from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.agent.budget import BudgetTracker, Continue, Stop
from simtj_planning_agent.limits import MAX_TOOL_CALLS, MAX_TOTAL_TOKENS

events = st.lists(
    st.one_of(
        st.tuples(st.just("tool"), st.just(0), st.just(0)),
        st.tuples(st.just("usage"), st.integers(0, 20_000), st.integers(0, 4_096)),
    ),
    max_size=40,
)


@given(events)
def test_property_21_the_budget_stops_the_loop_at_the_tool_and_token_limits(
    sequence: list[tuple[str, int, int]],
) -> None:
    """Feature: ai-planning-agent, Property 21: The budget stops the loop at the tool and token limits
    Validates: Requirements 8.1, 8.2
    """
    tracker = BudgetTracker(started_at=0.0)
    calls = tokens = 0
    expected: Stop | None = None
    for kind, inp, out in sequence:
        if kind == "tool":
            decision = tracker.on_tool_call()
            if expected is None and calls >= MAX_TOOL_CALLS:
                expected = Stop("TOOL_LIMIT")  # the ninth call is stopped before it runs
            if expected is None:
                calls += 1
        else:
            decision = tracker.on_usage(inp, out)
            tokens += inp + out
            if expected is None and tokens >= MAX_TOTAL_TOKENS:
                expected = Stop("TOKEN_LIMIT")
        assert decision == (expected if expected is not None else Continue())
        assert tracker.tool_calls == calls <= MAX_TOOL_CALLS
        assert tracker.on_tick(1.0) == (expected if expected is not None else Continue())
    assert tracker.remaining_tokens() == max(0, MAX_TOTAL_TOKENS - tokens)
