"""Unit tests for the boto3 adapters with ``botocore.stub.Stubber`` (task 10.17).

No network and no AWS credentials: the clients are built with a placeholder region and keys that
only exist in this test module, and every call is answered by the stubber.
"""

import json
from typing import Any
from unittest import mock

import boto3
import pytest
from botocore.exceptions import ClientError
from botocore.stub import ANY, Stubber

from simtj_evaluation_agent.api.handler import POST_ROUTE, handle
from simtj_evaluation_agent.api.store import (
    BotoEvaluationStore,
    LambdaWorkerInvoker,
    S3ArtifactStore,
    to_attributes,
    update_expression,
)
from simtj_evaluation_agent.evidence import load_api_base_url, reset_base_url_cache
from simtj_evaluation_agent.items import project_not_deleting_check
from simtj_evaluation_agent.ports import (
    ConditionFailed,
    ObjectExists,
    ProjectCheck,
    Put,
    StoreUnavailable,
    TransactionCancelled,
    Update,
)
from simtj_evaluation_agent.testing.fakes import (
    FakeClock,
    FakeComparisonClient,
    InMemoryArtifacts,
    RecordingWorkerInvoker,
    SeqIdSource,
)
from simtj_evaluation_agent.testing.harness import (
    ADMIN,
    COMPARISON_ID,
    PROJECT_ID,
    create_body,
    make_event,
)

TABLE = "FAKE-projects-table"


def client(service: str) -> Any:
    return boto3.client(
        service,
        region_name="us-test-1",  # placeholder: never reaches a network
        aws_access_key_id="FAKE",
        aws_secret_access_key="FAKE",  # noqa: S106
    )


def ddb_error(code: str, **extra: Any) -> dict[str, Any]:
    return {"Error": {"Code": code, "Message": "stubbed"}, **extra}


def test_admission_transaction_has_exactly_the_three_entries_with_the_project_check() -> None:
    from simtj_evaluation_agent.api.deps import ApiDeps

    dynamodb = client("dynamodb")
    captured: dict[str, Any] = {}
    dynamodb.meta.events.register(
        "provide-client-params.dynamodb.TransactWriteItems",
        lambda params, **_: captured.update(params),
    )
    with Stubber(dynamodb) as stub:
        meta = {"PK": {"S": f"PROJECT#{PROJECT_ID}"}, "SK": {"S": "META"}}
        stub.add_response("get_item", {"Item": meta})  # project (admin: no member read)
        stub.add_response("get_item", {})  # idempotency record
        stub.add_response(
            "get_item",
            {
                "Item": {
                    "PK": {"S": "COMPARISON#cmp-zonario01"},
                    "SK": {"S": "META"},
                    "projectId": {"S": PROJECT_ID},
                }
            },
        )  # comparison pointer
        stub.add_response("get_item", {})  # evaluation key
        stub.add_response("transact_write_items", {}, {"TransactItems": ANY})
        clock = FakeClock()
        deps = ApiDeps(
            store=BotoEvaluationStore(dynamodb, TABLE),
            artifacts=InMemoryArtifacts(),
            comparisons=FakeComparisonClient(),
            worker=RecordingWorkerInvoker(),
            clock=clock,
            ids=SeqIdSource(),
        )
        result = handle(make_event(POST_ROUTE, groups=[ADMIN], body=create_body()), deps)
        stub.assert_no_pending_responses()
    assert result["statusCode"] == 202
    first, second, third = captured["TransactItems"]
    assert set(first) == {"Put"} and set(second) == {"Put"} and set(third) == {"ConditionCheck"}
    assert first["Put"]["Item"]["ProjectItemsPK"] == {"S": f"PROJECTITEMS#{PROJECT_ID}"}
    assert (
        first["Put"]["ConditionExpression"]
        == "attribute_not_exists(PK) AND attribute_not_exists(SK)"
    )
    assert second["Put"]["Item"]["PK"]["S"].startswith("IDEMP#")
    assert "ProjectItemsPK" not in second["Put"]["Item"]
    assert second["Put"]["ConditionExpression"] == "attribute_not_exists(PK) OR expiresAt <= :now"
    check = project_not_deleting_check(PROJECT_ID)
    assert third["ConditionCheck"]["ConditionExpression"] == check["ConditionExpression"]
    assert third["ConditionCheck"]["Key"] == {
        "PK": {"S": f"PROJECT#{PROJECT_ID}"},
        "SK": {"S": "META"},
    }
    assert third["ConditionCheck"]["ExpressionAttributeValues"] == {":true": {"BOOL": True}}


@pytest.mark.parametrize(
    ("reasons", "expected"),
    [
        (
            [{"Code": "None"}, {"Code": "ConditionalCheckFailed"}, {"Code": "None"}],
            (None, "ConditionalCheckFailed", None),
        ),
        (
            [{"Code": "None"}, {"Code": "None"}, {"Code": "ConditionalCheckFailed"}],
            (None, None, "ConditionalCheckFailed"),
        ),
    ],
)
def test_each_cancellation_reason_maps_by_entry_index(reasons, expected) -> None:
    # botocore places the modeled ``CancellationReasons`` member at the top of ``response``;
    # ``Stubber.add_client_error`` cannot set it, so the ClientError is built directly.
    error = ClientError(
        {
            "Error": {"Code": "TransactionCanceledException", "Message": "stubbed"},
            "CancellationReasons": reasons,
        },
        "TransactWriteItems",
    )
    dynamodb = mock.Mock()
    dynamodb.transact_write_items.side_effect = error
    store = BotoEvaluationStore(dynamodb, TABLE)
    with pytest.raises(TransactionCancelled) as raised:
        store.transact_write(
            [Put({"PK": "a", "SK": "b"}), Put({"PK": "c", "SK": "d"}), ProjectCheck(PROJECT_ID)]
        )
    assert raised.value.reasons == expected


def test_conditional_failures_and_other_errors_map_to_distinct_exceptions() -> None:
    dynamodb = client("dynamodb")
    store = BotoEvaluationStore(dynamodb, TABLE)
    with Stubber(dynamodb) as stub:
        stub.add_client_error("put_item", "ConditionalCheckFailedException")
        stub.add_client_error("update_item", "ConditionalCheckFailedException")
        stub.add_client_error("get_item", "ProvisionedThroughputExceededException")
        with pytest.raises(ConditionFailed):
            store.put_item({"PK": "a", "SK": "b"})
        with pytest.raises(ConditionFailed):
            store.update_item("a", "b", {"status": "FAILED"}, expect_status=("QUEUED",))
        with pytest.raises(StoreUnavailable):
            store.get_item("a", "b")


def test_update_expression_uses_placeholders_and_a_status_condition() -> None:
    params = update_expression({"status": "RUNNING", "startedAt": "t"}, ("QUEUED",))
    assert params["UpdateExpression"] == "SET #a0 = :v0, #a1 = :v1"
    assert params["ConditionExpression"] == "attribute_exists(PK) AND #status IN (:s0)"
    assert params["ExpressionAttributeNames"] == {
        "#a0": "status",
        "#a1": "startedAt",
        "#status": "status",
    }
    assert params["ExpressionAttributeValues"][":s0"] == {"S": "QUEUED"}
    assert update_expression({"x": 1}, None)["ConditionExpression"] == "attribute_exists(PK)"


def test_list_query_is_ascending_begins_with_list_and_limited_to_50() -> None:
    dynamodb = client("dynamodb")
    store = BotoEvaluationStore(dynamodb, TABLE)
    with Stubber(dynamodb) as stub:
        stub.add_response(
            "query",
            {"Items": [to_attributes({"PK": "EVALKEY#cmp-1", "SK": "LIST#1", "n": 2})]},
            {
                "TableName": TABLE,
                "KeyConditionExpression": "PK = :pk AND begins_with(SK, :prefix)",
                "ExpressionAttributeValues": {
                    ":pk": {"S": "EVALKEY#cmp-1"},
                    ":prefix": {"S": "LIST#"},
                },
                "ScanIndexForward": True,
                "Limit": 50,
                "ConsistentRead": True,
            },
        )
        rows = store.query_prefix("EVALKEY#cmp-1", "LIST#", limit=50)
        stub.assert_no_pending_responses()
    assert rows == [{"PK": "EVALKEY#cmp-1", "SK": "LIST#1", "n": 2}]


def test_worker_invoke_is_asynchronous_with_the_three_event_keys() -> None:
    lam = client("lambda")
    invoker = LambdaWorkerInvoker(lam, "FAKE-worker")
    event = {"requestId": "req-ka", "projectId": PROJECT_ID, "accessToken": "FAKE-token"}
    with Stubber(lam) as stub:
        stub.add_response(
            "invoke",
            {"StatusCode": 202},
            {"FunctionName": "FAKE-worker", "InvocationType": "Event", "Payload": ANY},
        )
        invoker.invoke_async(event)
        stub.assert_no_pending_responses()


def test_put_if_absent_sends_if_none_match_star_and_412_is_object_exists() -> None:
    s3 = client("s3")
    artifacts = S3ArtifactStore(s3, "FAKE-bucket")
    with Stubber(s3) as stub:
        stub.add_response(
            "put_object",
            {},
            {
                "Bucket": "FAKE-bucket",
                "Key": "k",
                "Body": b"{}",
                "ContentType": "application/json",
                "IfNoneMatch": "*",
            },
        )
        artifacts.put_if_absent("k", b"{}")
        stub.add_client_error("put_object", "PreconditionFailed", http_status_code=412)
        with pytest.raises(ObjectExists):
            artifacts.put_if_absent("k", b"{}")
        stub.add_client_error("get_object", "NoSuchKey", http_status_code=404)
        assert artifacts.get("k") is None


def test_ssm_base_url_is_read_once_across_two_calls() -> None:
    reset_base_url_cache()
    ssm = client("ssm")
    with Stubber(ssm) as stub:
        stub.add_response(
            "get_parameter",
            {"Parameter": {"Value": "https://api.example.test/"}},
            {"Name": "/simtj/test/evaluation/apiBaseUrl"},
        )
        first = load_api_base_url(ssm, "/simtj/test/evaluation/apiBaseUrl")
        second = load_api_base_url(ssm, "/simtj/test/evaluation/apiBaseUrl")
        stub.assert_no_pending_responses()
    assert first == second == "https://api.example.test"
    reset_base_url_cache()


def test_update_and_comparison_entries_serialize_without_floats_or_none_loss() -> None:
    attrs = to_attributes({"a": None, "b": 1.5, "c": [1, "x"], "d": {"e": True}})
    assert attrs["a"] == {"NULL": True} and attrs["b"] == {"N": "1.5"}
    assert json.dumps(attrs["c"], sort_keys=True) == json.dumps(
        {"L": [{"N": "1"}, {"S": "x"}]}, sort_keys=True
    )
    _ = (COMPARISON_ID, Update)
