"""Feature: ai-evaluation-agent, Property 35: The correlation ID reaches every hop.
Validates: Requirements 11.3, 8.9

A scripted model drives generated tool-call sequences through the in-process runtime; no
recording is needed. API → Comparison_Service → Evaluation_Request → worker → evidence reads →
runtime payload → tool reads → report → final log line.
"""

import uuid

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.api.comparison_client import Ok
from simtj_evaluation_agent.api.handler import POST_ROUTE
from simtj_evaluation_agent.contracts import canonical_json, parse_contract
from simtj_evaluation_agent.testing.eval_support import InProcessRuntimeInvoker
from simtj_evaluation_agent.testing.generators import accepted_output, context_for
from simtj_evaluation_agent.testing.harness import (
    TOKEN,
    ApiWorld,
    WorkerWorld,
    create_body,
    make_event,
)
from simtj_evaluation_agent.testing.scripted_model import CallTools, Say, ScriptedModel
from simtj_evaluation_agent.tools.specs import TOOL_NAMES
from simtj_evaluation_agent.worker.handler import handle


@given(
    correlation=st.uuids(version=4).map(str),
    extra_calls=st.lists(st.sampled_from(TOOL_NAMES), max_size=4),
    pair_form=st.booleans(),
)
def test_property_35_the_correlation_id_reaches_every_hop(
    correlation: str, extra_calls: list[str], pair_form: bool
) -> None:
    world = WorkerWorld()
    api = ApiWorld(store=world.store, artifacts=world.artifacts, ids=world.ids)
    api.script(Ok(world.comparison_id))
    body = (
        {
            "baselineRunId": "run-baseline0",
            "comparisonRunIds": ["run-candidate0"],
            "locale": "en-US",
        }
        if pair_form
        else create_body(comparisonId=world.comparison_id)
    )
    event = make_event(
        POST_ROUTE,
        project_id=world.project_id,
        body=body,
        extra_headers={"x-correlation-id": correlation},
    )
    status, accepted = api.call(event)
    assert status == 202 and accepted["correlationId"] == correlation
    if pair_form:
        assert api.comparisons.calls[0]["correlationId"] == correlation  # Comparison_Service hop
    assert world.item(accepted["requestId"])["correlationId"] == correlation  # stored request

    comparison = parse_contract("ComparisonResult", world.case["comparison"]).value
    final = canonical_json(accepted_output(context_for(comparison)))
    turns = [CallTools(tuple((n, {}) for n in ("get_comparison_result", *extra_calls))), Say(final)]
    runtime = InProcessRuntimeInvoker(world, lambda: ScriptedModel(list(turns)), "scripted")
    world.runtime = runtime  # type: ignore[assignment]
    handle(api.worker.events[0], world.deps())

    assert runtime.calls[0]["payload"].correlation_id == correlation  # runtime payload
    item = world.item(accepted["requestId"])
    assert item["status"] == "SUCCEEDED", item.get("failureCategory")
    # Every SimTJ API read (worker evidence and tool reads) carries the ID and the caller token.
    reads = world.api.api_requests()
    assert reads
    for request in reads:
        assert request.headers["x-correlation-id"] == correlation
        assert request.headers["authorization"] == f"Bearer {TOKEN}"
    report_wire = api.get(accepted["requestId"], project_id=world.project_id)[1]["report"]
    assert report_wire["correlationId"] == correlation  # report
    completed = world.logger.events("evaluation.request.completed")[0]
    assert completed["correlationId"] == correlation  # final log line
    assert uuid.UUID(correlation)
