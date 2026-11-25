from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.tools.caps import HttpOutcome, to_tool_error

_JSON = st.recursive(
    st.none() | st.booleans() | st.integers() | st.text(max_size=20),
    lambda children: (
        st.lists(children, max_size=3)
        | st.dictionaries(st.text(min_size=1, max_size=10), children, max_size=3)
    ),
    max_leaves=8,
)
_OUTCOMES = st.one_of(
    st.builds(HttpOutcome, status=st.integers(200, 599), body=_JSON),
    st.builds(HttpOutcome, status=st.none(), body=_JSON, timed_out=st.just(True)),
)
_EXPECTED = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND"}


def _strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for k, v in value.items() for s in [k, *_strings(v)]]
    if isinstance(value, list):
        return [s for v in value for s in _strings(v)]
    return []


@given(_OUTCOMES)
def test_property_11_denied_reads_give_data_free_tool_errors(outcome: HttpOutcome) -> None:
    """Feature: ai-planning-agent, Property 11: Denied reads give data-free tool errors

    Validates: Requirements 2.2
    """
    result = to_tool_error(outcome)
    success = not outcome.timed_out and outcome.status is not None and 200 <= outcome.status <= 299
    if success:
        assert result is None
        return
    assert result is not None and set(result) == {"error"} and set(result["error"]) == {"code"}
    expected = (
        "SERVICE_UNAVAILABLE"
        if outcome.timed_out
        else _EXPECTED.get(outcome.status or 0, "SERVICE_UNAVAILABLE")
    )
    assert result["error"]["code"] == expected
    # nothing from the response body is carried into the error
    carried = set(_strings(result))
    body_strings = set(_strings(outcome.body)) - {"error", "code", expected}
    assert not (carried & body_strings)
