"""Unit tests for the Evaluation_Worker (task 11.12). Everything is a FAKE or a FIXTURE."""

import io

import boto3
import pytest
import urllib3
from botocore.awsrequest import AWSResponse

from simtj_evaluation_agent.contracts import canonical_json, load_json
from simtj_evaluation_agent.ports import TransactionCancelled
from simtj_evaluation_agent.testing.harness import (
    FAKE_REGION,
    PROJECT_ID,
    TOKEN,
    WorkerWorld,
)
from simtj_evaluation_agent.worker.invoke import (
    TOKEN_HEADER,
    AgentInvocationPayload,
    BotoRuntimeInvoker,
    attempt_timeout_seconds,
    classify_failure,
    session_id_for,
)


def test_request_is_running_with_started_at_and_attempt_set_while_the_runtime_is_called() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    seen: dict[str, object] = {}
    response = world.ok_response()

    class Probe:
        calls: list = []

        def invoke(self, payload, token, *, session_id, timeout_seconds):  # noqa: ANN001
            item = world.item(request_id)
            seen.update(status=item["status"], attempt=item["attempt"], started=item["startedAt"])
            return response

    world.runtime = Probe()  # type: ignore[assignment]
    world.run(request_id)
    assert seen == {
        "status": "RUNNING",
        "attempt": 1,
        "started": world.item(request_id)["startedAt"],
    }


def test_succeeded_item_records_model_and_version_ids_and_usage() -> None:
    world = WorkerWorld()
    request_id = world.queue(goal="reduce_travel_time", locale="es-MX")
    world.runtime._script.append(world.ok_response(goal="reduce_travel_time", locale="es-MX"))
    world.run(request_id)
    item = world.item(request_id)
    assert item["status"] == "SUCCEEDED"
    assert (item["modelId"], item["promptVersion"], item["toolSetVersion"]) == (
        "FAKE-model-id",
        world.config.prompt_version,
        world.config.tool_set_version,
    )
    assert item["usage"] == {
        "attempts": 1,
        "inputTokens": 1200,
        "outputTokens": 300,
        "agentLatencyMs": 1500,
    }
    assert item["resultChecksum"].startswith("sha256:") and item["reportId"].startswith("rep-")
    key = world.store.get_item(f"EVALKEY#{world.comparison_id}", f"KEY#{item['evaluationKey']}")
    assert key is not None and key["requestId"] == request_id
    assert len(world.store.query_prefix(f"EVALKEY#{world.comparison_id}", "LIST#", limit=50)) == 1


def test_duplicate_event_exits_with_no_write() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    world.runtime._script.append(world.ok_response())
    world.run(request_id)
    before = world.store.snapshot()
    world.run(request_id)  # the request is no longer QUEUED
    assert world.store.snapshot() == before
    assert len(world.runtime.calls) == 1 and len(world.artifacts.writes) == 1
    assert (
        world.logger.events("evaluation.request.duplicate")[0]["failureCategory"]
        == "DUPLICATE_EVENT"
    )


def test_mismatched_runtime_versions_fail_as_version_skew_without_a_retry() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    world.runtime._script.append(world.ok_response(prompt_version="evaluation-system@1+other"))
    world.run(request_id)
    item = world.item(request_id)
    assert (item["status"], item["failureCategory"]) == ("FAILED", "VERSION_SKEW")
    assert len(world.runtime.calls) == 1 and item["failure"]["code"] == "INTERNAL_ERROR"


def test_a_ledger_digest_that_disagrees_with_the_workers_manifest_is_an_evidence_mismatch() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    response = world.ok_response()
    run_id = next(iter(response.tool_ledger.manifest_digests))
    response.tool_ledger.manifest_digests[run_id] = "0" * 64
    world.runtime._script.append(response)
    world.run(request_id)
    assert world.item(request_id)["failureCategory"] == "EVIDENCE_MISMATCH"
    assert len(world.runtime.calls) == 1


def test_comparison_core_over_the_cap_fails_without_invoking(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from simtj_evaluation_agent.worker import handler

    monkeypatch.setattr(handler, "TOOL_MAX_RESPONSE_BYTES", 100)  # the real cap is 32 KiB
    world = WorkerWorld()
    request_id = world.queue()
    world.run(request_id)
    item = world.item(request_id)
    assert (item["status"], item["failureCategory"]) == ("FAILED", "COMPARISON_TOO_LARGE")
    assert item["failure"]["code"] == "INTERNAL_ERROR" and world.runtime.calls == []


# -- token handling over a real SigV4 signature (no network, FAKE credentials) -----------------
def _signed_client(captured: dict, body: bytes):  # noqa: ANN202
    client = boto3.client(
        "bedrock-agentcore",
        region_name=FAKE_REGION,
        aws_access_key_id="FAKE",
        aws_secret_access_key="FAKE",  # noqa: S106
    )

    def send(request, **_):  # noqa: ANN001, ANN003, ANN202
        captured["headers"] = {k.lower(): v for k, v in request.headers.items()}
        captured["body"] = request.body
        raw = urllib3.HTTPResponse(
            body=io.BytesIO(body),
            status=200,
            headers={"content-type": "application/json"},
            preload_content=False,
        )
        return AWSResponse(request.url, 200, {"content-type": "application/json"}, raw)

    client.meta.events.register("before-send.bedrock-agentcore.InvokeAgentRuntime", send)
    return client


def test_the_token_is_in_the_signed_header_and_absent_from_the_payload_bytes() -> None:
    world = WorkerWorld()
    response = world.ok_response()
    wire = canonical_json(response.model_dump(mode="json", by_alias=True)).encode()
    captured: dict = {}
    invoker = BotoRuntimeInvoker(
        lambda timeout: _signed_client(captured, wire),
        "arn:aws:bedrock-agentcore:us-test-1:000000000000:runtime/FAKE",
        model_id="FAKE-model-id",
        prompt_version=world.config.prompt_version,
        tool_set_version=world.config.tool_set_version,
    )
    payload = AgentInvocationPayload(
        request_id="req-ka",
        correlation_id="11111111-2222-3333-4444-555555555555",
        project_id=PROJECT_ID,
        comparison_id=world.comparison_id,
        goal=None,
        locale="en-US",
    )
    result = invoker.invoke(
        payload, TOKEN, session_id=session_id_for("req-k" + "a" * 26, 1), timeout_seconds=100
    )
    assert result.outcome == "OUTPUT" and result.usage.input_tokens == 1200
    headers = captured["headers"]
    sent = headers[TOKEN_HEADER.lower()]
    assert (sent.decode() if isinstance(sent, bytes) else sent) == TOKEN
    authorization = headers["authorization"]
    authorization = authorization.decode() if isinstance(authorization, bytes) else authorization
    assert TOKEN_HEADER.lower() in authorization  # it is one of the signed headers
    body = captured["body"] if isinstance(captured["body"], bytes) else captured["body"].encode()
    assert TOKEN.encode() not in body
    assert set(load_json(body)) == {
        "requestId",
        "correlationId",
        "projectId",
        "comparisonId",
        "goal",
        "locale",
    }


def test_runtime_failures_are_classified_without_leaking_text() -> None:
    from botocore.exceptions import ClientError, ReadTimeoutError

    throttled = ClientError({"Error": {"Code": "ThrottlingException", "Message": "x"}}, "Op")
    broken = ClientError({"Error": {"Code": "ServiceException", "Message": "SECRET"}}, "Op")
    assert classify_failure(throttled) == "THROTTLED"
    assert classify_failure(ReadTimeoutError(endpoint_url="https://x")) == "ATTEMPT_TIMEOUT"
    assert classify_failure(broken) == "MODEL_ERROR"
    assert attempt_timeout_seconds(290) == 120 and attempt_timeout_seconds(100) == 80
    assert attempt_timeout_seconds(10) == 1.0


# -- project deletion (7.10) ---------------------------------------------------------------------
def test_a_claim_cancelled_by_the_project_check_deletes_exactly_its_own_object() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    world.runtime._script.append(world.ok_response())
    world.store.before["transact_write"] = lambda: world.store.set_deleting(world.project_id)
    world.run(request_id)
    item = world.item(request_id)
    assert item["status"] == "RUNNING"  # left unchanged
    assert world.artifacts.deletes == world.artifacts.writes and len(world.artifacts.writes) == 1
    assert world.artifacts.objects == {}
    events = world.logger.events("evaluation.persist.outcome")
    assert [e["failureCategory"] for e in events] == ["PROJECT_DELETING"]
    assert not [k for k in world.store.snapshot() if k[0].startswith("EVALKEY#")]


def test_a_claimed_key_deletes_nothing_and_the_reusing_request_gets_one_list_entry() -> None:
    world = WorkerWorld()
    first, second = world.queue(), world.queue()
    world.runtime._script.extend([world.ok_response(), world.ok_response()])
    original = world.runtime.invoke

    def invoke(*args, **kwargs):  # type: ignore[no-untyped-def]
        if not world.runtime.calls:  # the other worker finishes during this model call
            world.runtime.invoke = original  # type: ignore[method-assign]
            world.run(second)
        return original(*args, **kwargs)

    world.runtime.invoke = invoke  # type: ignore[method-assign]
    world.run(first)
    a, b = world.item(first), world.item(second)
    assert (a["status"], b["status"]) == ("SUCCEEDED", "SUCCEEDED")
    assert a["reportId"] == b["reportId"] and a["resultS3Key"] == b["resultS3Key"]
    assert world.artifacts.deletes == []
    assert len(world.artifacts.writes) == 2  # the first worker's object is stranded, not read
    assert len(world.store.query_prefix(f"EVALKEY#{world.comparison_id}", "LIST#", limit=50)) == 2
    assert "STRANDED_ARTIFACT" in [
        e["failureCategory"] for e in world.logger.events("evaluation.persist.outcome")
    ]


def test_a_second_request_with_the_same_key_reuses_the_report_without_a_model_call() -> None:
    world = WorkerWorld()
    first, second = world.queue(), world.queue()
    world.runtime._script.append(world.ok_response())
    world.run(first)
    world.run(second)
    assert len(world.runtime.calls) == 1 and len(world.artifacts.writes) == 1
    assert world.item(second)["reportId"] == world.item(first)["reportId"]
    assert len(world.store.query_prefix(f"EVALKEY#{world.comparison_id}", "LIST#", limit=50)) == 2


def test_stored_report_bytes_hold_no_prompt_line_and_no_ledger_field() -> None:
    from importlib import resources

    world = WorkerWorld()
    request_id = world.queue()
    world.runtime._script.append(world.ok_response())
    world.run(request_id)
    body = world.artifacts.objects[world.item(request_id)["resultS3Key"]].decode()
    prompt = resources.files("simtj_evaluation_agent.agent.prompts").joinpath("system.v1.md")
    for line in prompt.read_text().splitlines():
        if len(line.strip()) > 20:
            assert line.strip() not in body
    for word in ("toolLedger", "tool_ledger", "manifestDigests", "rawOutput", "accessToken"):
        assert word not in body


def test_membership_removed_while_queued_ends_failed_with_no_report() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    world.api.revoke(TOKEN, world.project_id)  # every evidence read now gets 404
    world.run(request_id)
    item = world.item(request_id)
    assert (item["status"], item["failureCategory"]) == ("FAILED", "EVIDENCE_UNAVAILABLE")
    assert (item["failure"]["code"], item["failure"]["retryable"]) == ("SERVICE_UNAVAILABLE", True)
    assert world.runtime.calls == [] and world.artifacts.writes == []
    assert all(r.headers.get("authorization") for r in world.api.api_requests())


def test_a_persist_transaction_cancelled_for_an_unknown_reason_is_a_failed_request() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    world.runtime._script.append(world.ok_response())
    real = world.store.transact_write

    def cancel(entries):  # type: ignore[no-untyped-def]
        raise TransactionCancelled([None, None, None, None])

    world.store.transact_write = cancel  # type: ignore[method-assign]
    world.run(request_id)
    world.store.transact_write = real  # type: ignore[method-assign]
    item = world.item(request_id)
    assert (item["status"], item["failureCategory"]) == ("FAILED", "PERSIST_FAILED")
    assert world.artifacts.deletes == []  # an unknown cancellation never deletes
    _ = pytest
