"""Unit tests for the item builders and the boto3 adapters (tasks 8.2, 8.14, 8.15).

The adapters run on real botocore clients wrapped in ``botocore.stub.Stubber``: every call is
answered by the stub, so no request leaves the process. The region and credentials below are
inert test values for client construction only (no endpoint is ever contacted).
"""

from datetime import UTC, datetime
from typing import Any

import boto3
import pytest
from botocore.stub import ANY, Stubber
from simtj_contracts import CreatePlanningRequest, parse_contract

from simtj_planning_agent.api.admission import ResolvedSource, admit
from simtj_planning_agent.api.store import (
    BotoPlanningStore,
    LambdaWorkerInvoker,
    S3ArtifactStore,
    SsmLimitsReader,
    item_size_bytes,
    planning_request_item,
    proposal_pointer_item,
    strip_key_attributes,
)
from simtj_planning_agent.limits import PLANNING_REQUEST_ITEM_MAX_BYTES
from simtj_planning_agent.ports import (
    ArtifactExists,
    LimitsUnavailable,
    TransactionCancelled,
    Update,
)
from simtj_planning_agent.testing.fakes import FakeLimits, RecordingWorkerInvoker

_CLIENT_ARGS: dict[str, Any] = {
    "region_name": "test-region-1",  # inert: Stubber answers before any endpoint is used
    "aws_access_key_id": "FAKE",
    "aws_secret_access_key": "FAKE",
}
NOW = datetime(2026, 11, 1, 12, 0, 0, tzinfo=UTC)
TABLE = "projects-table"


def _client(service: str) -> Any:
    return boto3.client(service, **_CLIENT_ARGS)


def _body() -> CreatePlanningRequest:
    result = parse_contract(
        "CreatePlanningRequest",
        {
            "areaId": "area-a",
            "scenarioId": "scn-a",
            "sourceScenarioVersionId": "v000001",
            "goal": "reduce_travel_time",
            "locale": "en-US",
        },
    )
    assert result.ok
    return result.value  # type: ignore[return-value]


def test_builders_set_project_items_pk_and_strip_keys() -> None:
    item = planning_request_item(
        request_id="req-1",
        project_id="prj-a",
        area_id="area-a",
        scenario_id="scn-a",
        source_scenario_version_id="v000001",
        base_network_revision_id="net-a",
        demand_revision_id="demand-a",
        goal="reduce_travel_time",
        locale="en-US",
        created_at=NOW,
        created_by="sub",
        correlation_id="cid",
        caller_role="simtj-admin",
    )
    assert item["ProjectItemsPK"] == "PROJECTITEMS#prj-a"
    assert (item["PK"], item["SK"], item["status"]) == ("PLANREQ#req-1", "META", "QUEUED")
    assert item["createdAt"] == "2026-11-01T12:00:00.000Z"
    pointer = proposal_pointer_item(
        proposal_id="prop-1",
        project_id="prj-a",
        scenario_id="scn-a",
        request_id="req-1",
        result_s3_key="projects/prj-a/ai/req-1/result.json",
        result_checksum="sha256:00",
    )
    assert (pointer["PK"], pointer["ProjectItemsPK"]) == ("PROPOSAL#prop-1", "PROJECTITEMS#prj-a")
    assert not {"PK", "SK", "ProjectItemsPK"} & set(strip_key_attributes(pointer))


def test_explicit_worst_case_item_size_is_below_16_kb() -> None:
    """Boundary: five rejections of ten 128-character IDs and a 500 x 4-byte message."""
    item = planning_request_item(
        request_id="req-a" + "z" * 47,
        project_id="prj-a" + "z" * 47,
        area_id="area-a" + "z" * 47,
        scenario_id="scn-a" + "z" * 47,
        source_scenario_version_id="v999999",
        base_network_revision_id="net-a" + "z" * 47,
        demand_revision_id="demand-a" + "z" * 47,
        goal="reduce_travel_time",
        locale="es-MX",
        created_at=NOW,
        created_by="f" * 36,
        correlation_id="f" * 36,
        caller_role="simtj-scenario-admin",
    )
    item["rejections"] = [
        {"candidateIndex": k, "reason": "UNKNOWN_REFERENCE", "unresolvedIds": ["x" * 128] * 10}
        for k in range(5)
    ]
    item["failure"] = {"code": "INTERNAL_ERROR", "message": "\U0001f600" * 500}
    size = item_size_bytes(item)
    assert size < PLANNING_REQUEST_ITEM_MAX_BYTES
    assert size > 8_000  # the bound is exercised, not trivially small


def test_admission_transaction_is_exactly_four_entries() -> None:
    client = _client("dynamodb")
    store = BotoPlanningStore(client, TABLE)
    with Stubber(client) as stub:
        stub.add_response(
            "get_item",
            {},
            {
                "TableName": TABLE,
                "Key": {"PK": {"S": "IDEMP#sub-1"}, "SK": {"S": "KEY#idem-key-0000000001"}},
                "ConsistentRead": True,
            },
        )
        captured: dict[str, Any] = {}

        def _capture(params: dict[str, Any], **_: Any) -> None:
            captured.update(params)

        client.meta.events.register("provide-client-params.dynamodb.TransactWriteItems", _capture)
        stub.add_response("transact_write_items", {}, {"TransactItems": ANY})
        worker = RecordingWorkerInvoker()
        result = admit(
            store=store,
            limits=FakeLimits(20),
            worker=worker,
            project_id="prj-a",
            caller_sub="sub-1",
            caller_role="simtj-admin",
            idempotency_key="idem-key-0000000001",
            request_hash="h",
            body=_body(),
            source=ResolvedSource("net-a", "demand-a"),
            access_token="FAKE-TOKEN",
            request_id="req-1",
            correlation_id="00000000-0000-4000-8000-000000000001",
            now=NOW,
        )
        stub.assert_no_pending_responses()
    assert result.status == 202
    items = captured["TransactItems"]
    assert [next(iter(entry)) for entry in items] == ["Update", "Put", "Put", "ConditionCheck"]
    counter, request, idem, check = (next(iter(e.values())) for e in items)
    assert counter["Key"] == {"PK": {"S": "AIRATE#sub-1"}, "SK": {"S": "DAY#2026-11-01"}}
    assert (
        "OR" in counter["ConditionExpression"]
        and "attribute_not_exists" in counter["ConditionExpression"]
    )
    assert request["Item"]["ProjectItemsPK"] == {"S": "PROJECTITEMS#prj-a"}
    assert request["Item"]["status"] == {"S": "QUEUED"}
    assert "note" not in request["Item"] and "FAKE-TOKEN" not in str(items)
    assert idem["Item"]["PK"] == {"S": "IDEMP#sub-1"}
    assert check["Key"] == {"PK": {"S": "PROJECT#prj-a"}, "SK": {"S": "META"}}
    names = check["ExpressionAttributeNames"]
    assert set(names.values()) == {"PK", "deleting"}
    assert check["ExpressionAttributeValues"] == {":v0": {"BOOL": True}}
    expression = check["ConditionExpression"]
    for placeholder, name in names.items():
        expression = expression.replace(placeholder, name)
    assert expression == (
        "attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :v0)"
    )


@pytest.mark.parametrize(
    ("codes", "outcome"),
    [
        (["ConditionalCheckFailed", "None", "None", "None"], "RATE_LIMITED"),
        (["None", "ConditionalCheckFailed", "None", "None"], "SERVICE_UNAVAILABLE"),
        (["None", "None", "ConditionalCheckFailed", "None"], "IDEMPOTENCY_RECHECK"),
        (["None", "None", "None", "ConditionalCheckFailed"], "PROJECT_DELETING"),
    ],
)
def test_cancellation_reasons_map_by_entry_index(codes: list[str], outcome: str) -> None:
    from simtj_planning_agent.api.rate_limit import admission_outcome

    client = _client("dynamodb")
    store = BotoPlanningStore(client, TABLE)
    with Stubber(client) as stub:
        stub.add_client_error(
            "transact_write_items",
            service_error_code="TransactionCanceledException",
            modeled_fields={"CancellationReasons": [{"Code": c} for c in codes]},
        )
        with pytest.raises(TransactionCancelled) as raised:
            store.transact([Update(key={"PK": "x", "SK": "y"}, set={"a": 1})])
    assert raised.value.reasons == tuple(None if c == "None" else c for c in codes)
    assert admission_outcome(raised.value.reasons) == outcome


def test_admission_outcomes_for_each_cancelled_entry() -> None:
    from simtj_planning_agent.api.rate_limit import admission_outcome

    reasons = ["ConditionalCheckFailed", None, None, None]
    assert admission_outcome(reasons) == "RATE_LIMITED"
    assert admission_outcome([None, None, "ConditionalCheckFailed", None]) == "IDEMPOTENCY_RECHECK"
    assert admission_outcome([None, None, None, "ConditionalCheckFailed"]) == "PROJECT_DELETING"
    assert admission_outcome([None, "ConditionalCheckFailed", None, None]) == "SERVICE_UNAVAILABLE"


def test_ssm_parameter_not_found_and_non_numeric_raise_limits_unavailable() -> None:
    client = _client("ssm")
    reader = SsmLimitsReader(client, "/simtj/dev/limits/")
    with Stubber(client) as stub:
        stub.add_client_error("get_parameter", service_error_code="ParameterNotFound")
        with pytest.raises(LimitsUnavailable):
            reader.max_ai_requests_per_user_per_day()
        stub.add_response(
            "get_parameter",
            {"Parameter": {"Name": "n", "Value": "twenty", "Type": "String"}},
            {"Name": "/simtj/dev/limits/maxAiRequestsPerUserPerDay"},
        )
        with pytest.raises(LimitsUnavailable):
            reader.max_ai_requests_per_user_per_day()
        stub.add_response(
            "get_parameter",
            {"Parameter": {"Name": "n", "Value": "20", "Type": "String"}},
            {"Name": "/simtj/dev/limits/maxAiRequestsPerUserPerDay"},
        )
        assert reader.max_ai_requests_per_user_per_day() == 20


def test_worker_invoke_uses_event_invocation_type() -> None:
    client = _client("lambda")
    invoker = LambdaWorkerInvoker(client, "planning-worker")
    with Stubber(client) as stub:
        stub.add_response(
            "invoke",
            {"StatusCode": 202},
            {"FunctionName": "planning-worker", "InvocationType": "Event", "Payload": ANY},
        )
        invoker.invoke_async({"requestId": "req-1", "projectId": "prj-a", "accessToken": "t"})
        stub.assert_no_pending_responses()


def test_s3_put_if_absent_sends_if_none_match_and_maps_412() -> None:
    client = _client("s3")
    artifacts = S3ArtifactStore(client, "bucket")
    with Stubber(client) as stub:
        stub.add_response(
            "put_object",
            {},
            {
                "Bucket": "bucket",
                "Key": "projects/prj-a/ai/req-1/result.json",
                "Body": b"{}",
                "ContentType": "application/json",
                "IfNoneMatch": "*",
            },
        )
        artifacts.put_if_absent("projects/prj-a/ai/req-1/result.json", b"{}")
        stub.add_client_error("put_object", service_error_code="PreconditionFailed")
        with pytest.raises(ArtifactExists):
            artifacts.put_if_absent("projects/prj-a/ai/req-1/result.json", b"{}")
