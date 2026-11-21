"""Feature: ai-evaluation-agent, Property 25: Denied reads give data-free tool errors.
Validates: Requirements 8.6
"""

import httpx
from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.testing.fixture_api import FixtureApi, load_case
from simtj_evaluation_agent.testing.harness import FAKE_REGION, TOKEN
from simtj_evaluation_agent.testing.toolset_support import (
    build,
    payload_of,
)
from simtj_evaluation_agent.tools.specs import TOOL_NAMES


@given(
    status=st.sampled_from((401, 403, 404, 500, 503)),
    name=st.sampled_from(TOOL_NAMES),
    canary=st.text(alphabet="xyzq", min_size=10, max_size=20).map(lambda s: "CANARY" + s),
    fail_on=st.sampled_from(("first", "later")),
)
def test_property_25_denied_reads_give_data_free_tool_errors(
    status: int, name: str, canary: str, fail_on: str
) -> None:
    api = FixtureApi(load_case("comparable"), region=FAKE_REGION)
    api.grant(TOKEN, "simtj-scenario-admin", api.case["comparison"]["projectId"])
    served = api.client()
    calls = {"n": 0}

    def transport(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        failing = fail_on == "first" or calls["n"] > 2
        if failing and request.url.host == "api.fixture.test":
            return httpx.Response(status, json={"code": "X", "message": canary, "detail": canary})
        return served._transport.handle_request(request)  # type: ignore[attr-defined]

    toolset = build(httpx.Client(transport=httpx.MockTransport(transport)))
    result = toolset.invoke(name, {})
    body = result["content"][0]["text"]
    expected = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND"}.get(
        status, "SERVICE_UNAVAILABLE"
    )
    if name == "get_comparison_result" and fail_on == "later":
        return  # the first read succeeded: there is nothing to deny
    assert result["status"] == "error"
    assert payload_of(result) == {"error": {"code": expected}}  # no data field (8.6)
    assert canary not in body
    assert toolset.ledger.calls[-1].ok is False and toolset.ledger.values == set()
