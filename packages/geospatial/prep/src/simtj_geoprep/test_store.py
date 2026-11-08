"""Adapter tests with botocore's Stubber: no network, no credentials, no AWS."""

from __future__ import annotations

import boto3
import pytest
from botocore.stub import Stubber

from simtj_geoprep.store import (
    ConditionFailed,
    DynamoDb,
    KeyExists,
    ParameterNotFound,
    S3Blob,
    SsmParams,
)


@pytest.fixture(autouse=True)
def _no_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    # Stubber short-circuits before signing; these values only satisfy client construction.
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "stub")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "stub")
    monkeypatch.setenv("AWS_DEFAULT_REGION", "us-west-2")


def test_put_sends_if_none_match_star() -> None:
    client = boto3.client("s3")
    with Stubber(client) as stub:
        stub.add_response(
            "put_object",
            {},
            {
                "Bucket": "b",
                "Key": "k",
                "Body": b"x",
                "ContentType": "application/json",
                "IfNoneMatch": "*",
            },
        )
        S3Blob("b", client).put_immutable("k", b"x", "application/json")
        stub.assert_no_pending_responses()


@pytest.mark.parametrize(
    "code,status", [("PreconditionFailed", 412), ("ConditionalRequestConflict", 409)]
)
def test_412_and_409_mean_key_exists(code: str, status: int) -> None:
    client = boto3.client("s3")
    with Stubber(client) as stub:
        stub.add_client_error("put_object", service_error_code=code, http_status_code=status)
        with pytest.raises(KeyExists):
            S3Blob("b", client).put_immutable("k", b"x", "application/json")


def test_other_s3_errors_propagate() -> None:
    client = boto3.client("s3")
    with Stubber(client) as stub:
        stub.add_client_error("put_object", service_error_code="AccessDenied", http_status_code=403)
        with pytest.raises(Exception, match="AccessDenied"):
            S3Blob("b", client).put_immutable("k", b"x", "application/json")


def test_get_missing_object_is_none() -> None:
    client = boto3.client("s3")
    with Stubber(client) as stub:
        stub.add_client_error("get_object", service_error_code="NoSuchKey", http_status_code=404)
        assert S3Blob("b", client).get("k") is None


def test_guarded_update_builds_a_status_in_condition() -> None:
    client = boto3.client("dynamodb")
    with Stubber(client) as stub:
        stub.add_response(
            "update_item",
            {},
            {
                "TableName": "t",
                "Key": {"PK": {"S": "PROJECT#p"}, "SK": {"S": "AREA#a"}},
                "UpdateExpression": "SET #s0 = :v0, #s1 = :v1 REMOVE #r0",
                "ConditionExpression": "#status IN (:src0, :src1)",
                "ExpressionAttributeNames": {
                    "#status": "status",
                    "#s0": "ProjectItemsPK",
                    "#s1": "status",
                    "#r0": "networkRevisionId",
                },
                "ExpressionAttributeValues": {
                    ":v0": {"S": "PROJECTITEMS#p"},
                    ":v1": {"S": "FAILED"},
                    ":src0": {"S": "PENDING"},
                    ":src1": {"S": "PREPARING"},
                },
            },
        )
        DynamoDb("t", client).guarded_update(
            "PROJECT#p",
            "AREA#a",
            status_in=("PENDING", "PREPARING"),
            set_values={"status": "FAILED", "ProjectItemsPK": "PROJECTITEMS#p"},
            remove=("networkRevisionId",),
        )
        stub.assert_no_pending_responses()


def test_failed_condition_maps_to_condition_failed() -> None:
    client = boto3.client("dynamodb")
    with Stubber(client) as stub:
        stub.add_client_error(
            "update_item",
            service_error_code="ConditionalCheckFailedException",
            http_status_code=400,
        )
        with pytest.raises(ConditionFailed):
            DynamoDb("t", client).guarded_update(
                "p", "s", status_in=("PENDING",), set_values={"status": "X"}
            )


def test_get_item_is_consistent_and_deserialized() -> None:
    client = boto3.client("dynamodb")
    with Stubber(client) as stub:
        stub.add_response(
            "get_item",
            {"Item": {"status": {"S": "PENDING"}, "bboxWgs84": {"L": [{"N": "1.5"}]}}},
            {"TableName": "t", "Key": {"PK": {"S": "p"}, "SK": {"S": "s"}}, "ConsistentRead": True},
        )
        item = DynamoDb("t", client).get_item("p", "s")
        assert item is not None and item["status"] == "PENDING"


def test_ssm_value_and_not_found() -> None:
    client = boto3.client("ssm")
    with Stubber(client) as stub:
        stub.add_response(
            "get_parameter",
            {"Parameter": {"Value": "20000"}},
            {"Name": "/x/maxNetworkEdges"},
        )
        stub.add_client_error("get_parameter", service_error_code="ParameterNotFound")
        params = SsmParams(client)
        assert params.get("/x/maxNetworkEdges") == "20000"
        with pytest.raises(ParameterNotFound):
            params.get("/x/other")


def test_endpoint_comes_from_the_standard_variable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AWS_ENDPOINT_URL_S3", "http://localhost:4566")
    assert S3Blob("b")._client.meta.endpoint_url == "http://localhost:4566"
