from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.testing.fakes import CapturingLogger
from simtj_planning_agent.testing.loop_support import run_loop
from simtj_planning_agent.tools.toolset import TOOL_NAMES

uuids = st.uuids(version=4).map(str)


@given(
    incoming=st.one_of(st.none(), uuids, st.just("not-a-uuid"), st.just("")),
    tools=st.lists(st.sampled_from(TOOL_NAMES), max_size=6),
    locale=st.sampled_from(["en-US", "es-MX"]),
)
def test_property_12_the_correlation_id_reaches_every_hop(
    incoming: str | None, tools: list[str], locale: str
) -> None:
    """Feature: ai-planning-agent, Property 12: The correlation ID reaches every hop
    Validates: Requirements 2.10, 7.3
    """
    headers = {"x-correlation-id": incoming} if incoming is not None else None
    with CapturingLogger() as logs:
        out = run_loop(token="FAKE-TOKEN-p12", tools=tools, locale=locale, headers=headers)
    cid = out["accepted"]["correlationId"]
    if incoming is not None and incoming and incoming != "not-a-uuid":
        assert cid == incoming  # a valid incoming header is kept
    else:
        assert cid != incoming  # otherwise a new UUID is generated
    assert out["item"]["correlationId"] == cid
    payloads = [r for r in out["runtime"].responses]
    assert payloads  # the runtime was invoked
    for request in out["api"].requests:
        assert request.headers["x-correlation-id"] == cid
    assert len(out["api"].requests) >= (1 if tools else 0)
    assert out["view"]["status"] == "SUCCEEDED"
    assert out["view"]["proposal"]["correlationId"] == cid
    (line,) = logs.events("planning.request.completed")
    assert line["correlationId"] == cid
    # The admission line carries it; a later GET poll is its own HTTP request with its own ID.
    (admission,) = [r for r in logs.events("planning.api.request") if r["routeKey"][:4] == "POST"]
    assert admission["correlationId"] == cid
