"""Unit tests for the Planning_Worker against FAKES (task 9.9).

Model responses are SYNTHETIC scripted outputs; no Bedrock, AgentCore or AWS call is made.
Requirements 1.9, 5.3, 6.1, 7.4, 14.7.
"""

import io
import json
from typing import Any

import boto3
import pytest
from botocore.awsrequest import AWSResponse

from simtj_planning_agent.testing.api_support import TOKEN, call, get_event
from simtj_planning_agent.testing.fakes import set_project_deleting
from simtj_planning_agent.testing.worker_support import (
    SYNTHETIC_MODEL_ID,
    admitted,
    failure,
    good_candidate,
    model_output,
    response,
    run_worker,
    stored,
)
from simtj_planning_agent.worker.invoke import (
    TOKEN_HEADER,
    AgentInvocationPayload,
    BotoRuntimeInvoker,
)
from simtj_planning_agent.worker.policy import FAILURE_MESSAGE

DEMAND = "demand-fixture-zona-rio-v1"


def _good(locale: str = "en-US") -> Any:
    return response(model_output([good_candidate(locale, DEMAND, "reduce_travel_time")]))


def test_running_with_started_at_and_attempt_while_the_runtime_is_called() -> None:
    world, event = admitted([_good()])
    seen: list[dict[str, Any]] = []
    world.runtime.on_call = lambda n: seen.append(stored(world, event["requestId"]))
    run_worker(world, event)
    assert seen[0]["status"] == "RUNNING"
    assert seen[0]["attempt"] == 1 and seen[0]["startedAt"]


def test_succeeded_item_records_model_prompt_and_tool_set_versions() -> None:
    world, event = admitted([_good()])
    logs = run_worker(world, event)
    item = stored(world, event["requestId"])
    assert item["status"] == "SUCCEEDED"
    assert item["modelId"] == SYNTHETIC_MODEL_ID
    assert item["promptVersion"].startswith("planning-system@1+")
    assert len(item["toolSetVersion"]) == 64
    (line,) = logs.events("planning.request.completed")
    assert line["status"] == "SUCCEEDED" and line["candidateCountKept"] == 1
    status, view = call(world.api, get_event(event["requestId"]))
    assert status == 200 and view["proposal"]["candidates"][0]["validated"] is False


def test_source_request_id_reaches_the_stored_proposal_and_only_then() -> None:
    world, event = admitted([_good()], source_request_id="req-01source")
    assert event["sourceRequestId"] == "req-01source"
    run_worker(world, event)
    status, view = call(world.api, get_event(event["requestId"]))
    assert status == 200 and view["proposal"]["sourceRequestId"] == "req-01source"
    plain, plain_event = admitted([_good()])
    assert "sourceRequestId" not in plain_event
    run_worker(plain, plain_event)
    _, plain_view = call(plain.api, get_event(plain_event["requestId"]))
    assert "sourceRequestId" not in plain_view["proposal"]


def test_duplicate_event_exits_with_no_write() -> None:
    world, event = admitted([_good()])
    run_worker(world, event)
    snapshot = world.api.store.snapshot()
    objects = dict(world.api.artifacts.objects)
    logs = run_worker(world, event)
    assert world.api.store.snapshot() == snapshot and world.api.artifacts.objects == objects
    assert [r["failureCategory"] for r in logs.events("planning.worker.skipped")] == [
        "DUPLICATE_EVENT"
    ]
    assert len(world.runtime.payloads) == 1


class _Raw:
    """Minimal urllib3-like body for a canned ``AWSResponse``."""

    def __init__(self, data: bytes) -> None:
        self._buffer = io.BytesIO(data)

    def stream(self, **_: Any) -> Any:
        yield self._buffer.read()

    def read(self, *args: Any, **_: Any) -> bytes:
        return self._buffer.read(*args)


def test_token_is_in_the_signed_header_and_absent_from_the_payload() -> None:
    """The real botocore client signs the request (inert FAKE credentials); a ``before-send``
    hook captures the signed request and answers it, so nothing is sent on the network."""
    client = boto3.client(
        "bedrock-agentcore",
        region_name="test-region-1",  # inert: the before-send hook answers every request
        aws_access_key_id="FAKE",
        aws_secret_access_key="FAKE",
    )
    canned = json.dumps(response(None, outcome="TOOL_LIMIT").model_dump(by_alias=True)).encode()
    seen: dict[str, Any] = {}

    def _send(request: Any, **_: Any) -> AWSResponse:
        seen["headers"] = {k.lower(): v for k, v in request.headers.items()}
        seen["body"] = request.body
        headers = {"Content-Type": "application/json"}
        return AWSResponse(request.url, 200, headers, _Raw(canned))

    client.meta.events.register("before-send.bedrock-agentcore.InvokeAgentRuntime", _send)
    arn = "arn:aws:bedrock-agentcore:test-region-1:000000000000:runtime/fake"
    invoker = BotoRuntimeInvoker(lambda _timeout: client, arn)
    payload = AgentInvocationPayload.model_validate(
        {
            "requestId": "req-" + "1".zfill(26),
            "correlationId": "00000000-0000-4000-8000-000000000001",
            "projectId": "prj-a",
            "areaId": "area-a",
            "scenarioId": "scn-a",
            "sourceScenarioVersionId": "v000001",
            "baseNetworkRevisionId": "net-a",
            "demandRevisionId": "demand-a",
            "goal": "reduce_travel_time",
            "locale": "en-US",
        }
    )
    session = "req-" + "1".zfill(26) + "::attempt-1"
    result = invoker.invoke(payload, TOKEN, session, 30)
    assert result.outcome == "TOOL_LIMIT"
    headers = seen["headers"]
    token_header = TOKEN_HEADER.lower()
    assert headers[token_header] in (TOKEN, TOKEN.encode())
    signed = headers["authorization"]
    signed = signed.decode() if isinstance(signed, bytes) else signed
    assert token_header in signed.split("SignedHeaders=")[1].split(",")[0].split(";")
    assert TOKEN.encode() not in seen["body"]  # never in the payload bytes (1.10)
    assert headers["x-amzn-bedrock-agentcore-runtime-session-id"] in (session, session.encode())
    assert "accessToken" not in payload.wire()


def test_project_deleted_between_running_and_persistence_publishes_nothing() -> None:
    world, event = admitted([_good()])
    world.runtime.on_call = lambda n: set_project_deleting(world.api.store)
    logs = run_worker(world, event)
    item = stored(world, event["requestId"])
    assert item["status"] == "RUNNING"
    assert world.api.store.items_with_prefix("PROPOSAL#") == []
    assert world.api.artifacts.objects == {}  # the worker deleted its own result.json
    assert len(world.api.artifacts.delete_log) == 1
    assert logs.events("planning.request.completed")[0]["failureCategory"] == "PROJECT_DELETING"
    status, out = call(world.api, get_event(event["requestId"]))
    assert (status, out["code"]) == (404, "NOT_FOUND")


def test_index_unavailable_fails_service_unavailable_in_es_mx() -> None:
    world, event = admitted([], locale="es-MX")
    world.index_loader.fail = True
    run_worker(world, event)
    item = stored(world, event["requestId"])
    assert item["status"] == "FAILED"
    assert item["failure"]["code"] == "SERVICE_UNAVAILABLE"
    assert item["failure"]["message"] == FAILURE_MESSAGE["es-MX"]
    assert world.runtime.payloads == []


def test_rejected_output_twice_fails_internal_error_with_rejections() -> None:
    bad = good_candidate("en-US", DEMAND, "reduce_travel_time")
    bad["rationale"] = "This change will reduce travel time."
    script = [response(model_output([bad])), response(model_output([bad]))]
    world, event = admitted(script)
    run_worker(world, event)
    item = stored(world, event["requestId"])
    assert item["status"] == "FAILED" and item["failure"]["code"] == "INTERNAL_ERROR"
    assert [r["reason"] for r in item["rejections"]] == ["CAUSAL_WORDING"]
    assert world.runtime.payloads[0] == world.runtime.payloads[1]
    assert world.runtime.sessions == [
        event["requestId"] + "::attempt-1",
        event["requestId"] + "::attempt-2",
    ]


def test_throttle_then_success_persists_on_attempt_two() -> None:
    world, event = admitted([failure("THROTTLED"), _good()])
    run_worker(world, event)
    item = stored(world, event["requestId"])
    assert item["status"] == "SUCCEEDED" and item["attempt"] == 2
    assert item["usage"]["attempts"] == 2


@pytest.mark.parametrize("category", ["ATTEMPT_TIMEOUT", "MODEL_ERROR", "THROTTLED"])
def test_two_service_failures_end_service_unavailable(category: str) -> None:
    world, event = admitted([failure(category), failure(category)])
    run_worker(world, event)
    item = stored(world, event["requestId"])
    assert (item["status"], item["failure"]["code"]) == ("FAILED", "SERVICE_UNAVAILABLE")
    assert item["failure"]["retryable"] is True


def test_unhandled_exception_marks_failed_and_reraises() -> None:
    world, event = admitted([RuntimeError("boom")])
    with pytest.raises(RuntimeError):
        run_worker(world, event)
    item = stored(world, event["requestId"])
    assert item["status"] == "FAILED" and item["failure"]["code"] == "INTERNAL_ERROR"
    assert "boom" not in json.dumps(item)
