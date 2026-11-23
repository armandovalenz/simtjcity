"""Feature: ai-evaluation-agent, Property 34: Logs carry only allowed fields and no sensitive text.
Validates: Requirements 11.1, 11.2
"""

import json
import logging

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import load_json
from simtj_evaluation_agent.logging import ALLOWED_LOG_FIELDS, UnknownLogField, log_event
from simtj_evaluation_agent.testing.harness import TOKEN, ApiWorld, WorkerWorld, create_body

SCENARIOS = ("success", "rejected-output", "insufficient", "evidence-unavailable", "timeout")
CANARY = st.text(alphabet="xyzq", min_size=12, max_size=24).map(lambda s: "CANARY" + s)


def _run(scenario: str, canary: str) -> WorkerWorld:
    world = WorkerWorld()
    if scenario == "insufficient":
        for run in world.case["runs"].values():
            run["resultsStatus"], run["manifest"] = 404, None
    if scenario == "evidence-unavailable":
        world.api.revoke(TOKEN)
    request_id = world.queue()
    if scenario == "success":
        response = world.ok_response()
        document = load_json(response.raw_output)  # build a model output with a canary
        document["caveats"].append(canary)
        world.runtime._script.append(world.ok_response(raw_output=json.dumps(document)))
    elif scenario == "rejected-output":
        bad = json.dumps({"narrative": canary, "prompt": canary})
        world.runtime._script.extend([world.ok_response(raw_output=bad)] * 2)
    elif scenario == "timeout":
        world.runtime._script.extend(
            [world.ok_response(outcome="ATTEMPT_TIMEOUT", raw_output=None)] * 2
        )
    world.run(request_id)
    return world


@given(scenario=st.sampled_from(SCENARIOS), canary=CANARY)
def test_property_34_logs_carry_only_allowed_fields_and_no_sensitive_text(
    scenario: str, canary: str
) -> None:
    world = _run(scenario, canary)
    assert world.logger.records, "the worker logs one completion line"
    completed = world.logger.events("evaluation.request.completed")
    assert len(completed) == 1 or scenario == "evidence-unavailable" and len(completed) == 1
    serialized = json.dumps(world.logger.records, sort_keys=True)
    for record in world.logger.records:
        assert set(record) <= ALLOWED_LOG_FIELDS
    # No token, no model text, no prompt, no narrative (11.2).
    assert TOKEN not in serialized and canary not in serialized
    for word in ("narrative", "recommendation", "caveats", "accessToken", "Bearer"):
        assert word not in serialized


@pytest.mark.parametrize("field", ["narrative", "accessToken", "prompt", "email", "authorization"])
def test_a_disallowed_field_is_refused_under_test_and_dropped_in_production(field: str) -> None:
    with pytest.raises(UnknownLogField):
        log_event("evaluation.test", strict=True, **{field: "SENSITIVE"})
    record = log_event("evaluation.test", strict=False, **{field: "SENSITIVE"})
    assert record == {"event": "evaluation.test"}


def test_api_logs_never_carry_the_token_or_the_request_body(
    caplog: pytest.LogCaptureFixture,
) -> None:
    api = ApiWorld()
    with caplog.at_level(logging.INFO, logger="simtj.evaluation"):
        status, _ = api.post(create_body(goal="reduce_travel_time"))
    assert status == 202
    text = " ".join(r.getMessage() for r in caplog.records)
    assert text and TOKEN not in text and "reduce_travel_time" not in text
    record = load_json(caplog.records[-1].getMessage())
    assert set(record) <= ALLOWED_LOG_FIELDS
    assert record["httpStatus"] == 202 and record["routeKey"].startswith("POST ")
