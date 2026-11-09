"""Unit tests for the boto3 adapters and the limits loader (task 12.4).

Every client is a real boto3 client driven by ``botocore.stub.Stubber``: requests are validated
against the service model and answered locally. Nothing here reaches AWS, no credentials are used
(the keys below are dummies that never leave the process), and no moto is involved. These tests
show the request shapes and the response mapping, not the behavior of DynamoDB or S3.
"""

from __future__ import annotations

import io
from typing import Any

import boto3
import pytest
from botocore.config import Config
from botocore.exceptions import ClientError
from botocore.response import StreamingBody
from botocore.stub import ANY, Stubber

from simtj_demand.aws_blobs import Boto3Blobs
from simtj_demand.aws_store import (
    Boto3Store,
    demand_pointer_item,
    fingerprint_claim_item,
)
from simtj_demand.errors import BuilderError
from simtj_demand.limits import PARAMETER_NAMES, load_limits, local_limits
from simtj_demand.ports import REMOVE, AlreadyExists, PublishResult, StatusUpdate

TABLE = "test-projects"
BUCKET = "test-artifacts"
PROJECT_ID = "prj-test"
FINGERPRINT = "sha256:" + "ab" * 32
CHECKSUM = "sha256:" + "cd" * 32
CORRELATION_ID = "11111111-1111-4111-8111-111111111111"
CREATED_AT = "2026-11-08T00:00:00.000Z"
ACTIVE = ("PENDING", "BUILDING")


def make_client(service: str) -> Any:
    return boto3.client(
        service,
        region_name="us-test-1",
        aws_access_key_id="dummy",  # noqa: S106 - never used: the Stubber answers locally
        aws_secret_access_key="dummy",  # noqa: S106
        config=Config(retries={"max_attempts": 0}),
    )


def pointer() -> dict[str, Any]:
    return demand_pointer_item(
        project_id=PROJECT_ID,
        demand_revision_id="demand-01abc",
        network_revision_id="net-0001",
        zone_set_revision_id="zones-0001",
        demand_build_id="dbuild-0001",
        input_fingerprint=FINGERPRINT,
        status="READY",
        correlation_id=CORRELATION_ID,
        created_at=CREATED_AT,
        manifest_s3_key=f"projects/{PROJECT_ID}/demand/demand-01abc/manifest.json",
        manifest_checksum=CHECKSUM,
    )


def claim() -> dict[str, Any]:
    return fingerprint_claim_item(
        project_id=PROJECT_ID,
        input_fingerprint=FINGERPRINT,
        demand_revision_id="demand-01abc",
        created_at=CREATED_AT,
    )


def build_update() -> StatusUpdate:
    return StatusUpdate(
        pk=f"PROJECT#{PROJECT_ID}",
        sk="DBUILD#dbuild-0001",
        to="READY",
        sources=ACTIVE,
        set_={"demandRevisionId": "demand-01abc"},
    )


# --- Boto3Store -----------------------------------------------------------------------------


@pytest.fixture
def ddb() -> Any:
    client = make_client("dynamodb")
    with Stubber(client) as stubber:
        yield client, stubber
        stubber.assert_no_pending_responses()


def cancelled(stubber: Stubber, *codes: str) -> None:
    stubber.add_client_error(
        "transact_write_items",
        service_error_code="TransactionCanceledException",
        http_status_code=400,
        modeled_fields={"CancellationReasons": [{"Code": c} for c in codes]},
    )


def test_table_name_comes_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PROJECTS_TABLE", TABLE)
    store = Boto3Store(client=make_client("dynamodb"))
    assert store._table == TABLE  # noqa: SLF001


def test_missing_table_name_is_internal_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PROJECTS_TABLE", raising=False)
    with pytest.raises(BuilderError) as caught:
        Boto3Store(client=make_client("dynamodb"))
    assert caught.value.code == "INTERNAL_ERROR"


def test_get_item_is_consistent_and_unmarshals(ddb: Any) -> None:
    client, stubber = ddb
    stubber.add_response(
        "get_item",
        {"Item": {"PK": {"S": "PROJECT#p"}, "SK": {"S": "X"}, "n": {"N": "3"}, "f": {"N": "0.5"}}},
        {
            "TableName": TABLE,
            "Key": {"PK": {"S": "PROJECT#p"}, "SK": {"S": "X"}},
            "ConsistentRead": True,
        },
    )
    item = Boto3Store(client, TABLE).get_item("PROJECT#p", "X")
    assert item == {"PK": "PROJECT#p", "SK": "X", "n": 3, "f": 0.5}
    assert isinstance(item["n"], int)  # type: ignore[index]


def test_get_item_absent_is_none(ddb: Any) -> None:
    client, stubber = ddb
    stubber.add_response("get_item", {}, None)
    assert Boto3Store(client, TABLE).get_item("PROJECT#p", "X") is None


def test_update_status_is_set_only_and_guarded(ddb: Any) -> None:
    client, stubber = ddb
    stubber.add_response(
        "update_item",
        {},
        {
            "TableName": TABLE,
            "Key": {"PK": {"S": "PROJECT#p"}, "SK": {"S": "DBUILD#b"}},
            "UpdateExpression": "SET #status = :to, #a0 = :v0",
            "ConditionExpression": "#status IN (:s0, :s1)",
            "ExpressionAttributeNames": {"#status": "status", "#a0": "demandRevisionId"},
            "ExpressionAttributeValues": {
                ":to": {"S": "READY"},
                ":v0": {"S": "demand-1"},
                ":s0": {"S": "PENDING"},
                ":s1": {"S": "BUILDING"},
            },
        },
    )
    store = Boto3Store(client, TABLE)
    assert store.update_status(
        "PROJECT#p", "DBUILD#b", "READY", ACTIVE, {"demandRevisionId": "demand-1"}
    )


def test_update_status_expression_has_no_remove(ddb: Any) -> None:
    client, stubber = ddb
    stubber.add_response(
        "update_item",
        {},
        {
            "TableName": TABLE,
            "Key": ANY,
            "UpdateExpression": ANY,
            "ConditionExpression": ANY,
            "ExpressionAttributeNames": ANY,
            "ExpressionAttributeValues": ANY,
        },
    )  # noqa: E501
    seen: list[str] = []
    client.meta.events.register(
        "provide-client-params.dynamodb.UpdateItem",
        lambda params, **_: seen.append(params["UpdateExpression"]),
    )
    failure = {"code": "DEMAND_PERSIST_FAILED", "retryable": True}
    Boto3Store(client, TABLE).update_status(
        "PROJECT#p", "DBUILD#b", "FAILED", ACTIVE, {"failure": failure}
    )
    assert seen and all("REMOVE" not in expression for expression in seen)
    assert seen[0].startswith("SET ")


def test_update_status_condition_failure_is_false(ddb: Any) -> None:
    client, stubber = ddb
    stubber.add_client_error("update_item", service_error_code="ConditionalCheckFailedException")
    assert not Boto3Store(client, TABLE).update_status(
        "PROJECT#p", "DBUILD#b", "BUILDING", ("PENDING",), {}
    )


def test_update_status_other_error_propagates(ddb: Any) -> None:
    client, stubber = ddb
    stubber.add_client_error(
        "update_item", service_error_code="ProvisionedThroughputExceededException"
    )
    with pytest.raises(ClientError):
        Boto3Store(client, TABLE).update_status(
            "PROJECT#p", "DBUILD#b", "BUILDING", ("PENDING",), {}
        )


def test_update_status_rejects_remove_and_key_attributes(ddb: Any) -> None:
    client, _ = ddb
    store = Boto3Store(client, TABLE)
    with pytest.raises(ValueError, match="REMOVE"):
        store.update_status("PROJECT#p", "DBUILD#b", "READY", ACTIVE, {"failure": REMOVE})
    for forbidden in ("PK", "SK", "ProjectItemsPK", "status"):
        with pytest.raises(ValueError, match="cannot be set"):
            store.update_status("PROJECT#p", "DBUILD#b", "READY", ACTIVE, {forbidden: "x"})
    with pytest.raises(ValueError, match="sources"):
        store.update_status("PROJECT#p", "DBUILD#b", "READY", (), {})


def test_put_if_absent_is_conditional(ddb: Any) -> None:
    client, stubber = ddb
    item = pointer()
    stubber.add_response(
        "put_item",
        {},
        {"TableName": TABLE, "Item": ANY, "ConditionExpression": "attribute_not_exists(PK)"},
    )
    stubber.add_client_error("put_item", service_error_code="ConditionalCheckFailedException")
    store = Boto3Store(client, TABLE)
    assert store.put_if_absent(item) is True
    assert store.put_if_absent(item) is False


def test_transact_publish_has_four_entries_with_meta_condition_check(ddb: Any) -> None:
    client, stubber = ddb
    captured: list[list[dict[str, Any]]] = []
    client.meta.events.register(
        "provide-client-params.dynamodb.TransactWriteItems",
        lambda params, **_: captured.append(params["TransactItems"]),
    )
    stubber.add_response("transact_write_items", {}, None)
    result = Boto3Store(client, TABLE).transact_publish(pointer(), claim(), build_update())
    assert result is PublishResult.PUBLISHED
    entries = captured[0]
    assert [next(iter(e)) for e in entries] == ["Put", "Put", "Update", "ConditionCheck"]
    assert entries[0]["Put"]["Item"]["SK"] == {"S": "DEMAND#demand-01abc"}
    assert entries[0]["Put"]["ConditionExpression"] == "attribute_not_exists(PK)"
    assert entries[1]["Put"]["Item"]["SK"] == {"S": f"DEMANDFP#{FINGERPRINT}"}
    assert entries[1]["Put"]["ConditionExpression"] == "attribute_not_exists(PK)"
    update = entries[2]["Update"]
    assert (
        update["UpdateExpression"].startswith("SET ") and "REMOVE" not in update["UpdateExpression"]
    )
    assert update["ConditionExpression"] == "#status IN (:s0, :s1)"
    assert update["Key"] == {
        "PK": {"S": f"PROJECT#{PROJECT_ID}"},
        "SK": {"S": "DBUILD#dbuild-0001"},
    }
    check = entries[3]["ConditionCheck"]
    assert check["Key"] == {"PK": {"S": f"PROJECT#{PROJECT_ID}"}, "SK": {"S": "META"}}
    assert check["ConditionExpression"] == "attribute_not_exists(deleting) OR deleting <> :true"
    assert check["ExpressionAttributeValues"] == {":true": {"BOOL": True}}
    assert all(e[next(iter(e))]["TableName"] == TABLE for e in entries)
    # The pointer keeps ProjectItemsPK (GP-21) and its GSI keys (GP-4).
    assert "ProjectItemsPK" in entries[0]["Put"]["Item"] and "GSI1PK" in entries[0]["Put"]["Item"]


@pytest.mark.parametrize(
    ("reasons", "expected"),
    [
        (("None", "None", "None", "ConditionalCheckFailed"), PublishResult.PROJECT_DELETING),
        (("None", "ConditionalCheckFailed", "None", "None"), PublishResult.CLAIM_EXISTS),
        (("None", "None", "ConditionalCheckFailed", "None"), PublishResult.BUILD_NOT_ACTIVE),
        (
            ("None", "ConditionalCheckFailed", "ConditionalCheckFailed", "ConditionalCheckFailed"),
            PublishResult.PROJECT_DELETING,
        ),
        (
            ("None", "ConditionalCheckFailed", "ConditionalCheckFailed", "None"),
            PublishResult.CLAIM_EXISTS,
        ),
    ],
)
def test_cancellation_reason_maps_by_entry_index(
    ddb: Any, reasons: tuple[str, ...], expected: PublishResult
) -> None:
    client, stubber = ddb
    cancelled(stubber, *reasons)
    assert (
        Boto3Store(client, TABLE).transact_publish(pointer(), claim(), build_update()) is expected
    )


@pytest.mark.parametrize(
    "reasons",
    [
        ("ConditionalCheckFailed", "None", "None", "None"),  # the pointer id already exists
        ("None", "None", "None", "None"),
        ("None", "None", "None", "TransactionConflict"),
        ("ThrottlingError", "None", "None", "None"),
    ],
)
def test_other_cancellations_are_demand_persist_failed(ddb: Any, reasons: tuple[str, ...]) -> None:
    client, stubber = ddb
    cancelled(stubber, *reasons)
    with pytest.raises(BuilderError) as caught:
        Boto3Store(client, TABLE).transact_publish(pointer(), claim(), build_update())
    assert caught.value.code == "DEMAND_PERSIST_FAILED"
    assert caught.value.retryable is True


def test_non_cancellation_errors_propagate(ddb: Any) -> None:
    client, stubber = ddb
    stubber.add_client_error("transact_write_items", service_error_code="InternalServerError")
    with pytest.raises(ClientError):
        Boto3Store(client, TABLE).transact_publish(pointer(), claim(), build_update())


# --- Boto3Blobs -----------------------------------------------------------------------------


@pytest.fixture
def s3() -> Any:
    client = make_client("s3")
    with Stubber(client) as stubber:
        yield client, stubber
        stubber.assert_no_pending_responses()


def test_bucket_comes_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ARTIFACT_BUCKET", BUCKET)
    assert Boto3Blobs(client=make_client("s3"))._bucket == BUCKET  # noqa: SLF001
    monkeypatch.delenv("ARTIFACT_BUCKET")
    with pytest.raises(BuilderError):
        Boto3Blobs(client=make_client("s3"))


def test_get_returns_the_bytes(s3: Any) -> None:
    client, stubber = s3
    body = b'{"a":1}'
    stubber.add_response(
        "get_object",
        {"Body": StreamingBody(io.BytesIO(body), len(body))},
        {"Bucket": BUCKET, "Key": "k/obj.json"},
    )
    assert Boto3Blobs(client, BUCKET).get("k/obj.json") == body


def test_get_missing_key_raises_key_error(s3: Any) -> None:
    client, stubber = s3
    stubber.add_client_error("get_object", service_error_code="NoSuchKey", http_status_code=404)
    with pytest.raises(KeyError):
        Boto3Blobs(client, BUCKET).get("k/missing")


def test_get_other_errors_propagate(s3: Any) -> None:
    client, stubber = s3
    stubber.add_client_error("get_object", service_error_code="AccessDenied", http_status_code=403)
    with pytest.raises(ClientError):
        Boto3Blobs(client, BUCKET).get("k/obj")


def test_put_carries_if_none_match(s3: Any) -> None:
    client, stubber = s3
    stubber.add_response(
        "put_object",
        {},
        {
            "Bucket": BUCKET,
            "Key": "k/trips.trips.xml",
            "Body": b"<routes/>",
            "ContentType": "application/xml",
            "IfNoneMatch": "*",
        },
    )
    Boto3Blobs(client, BUCKET).put_if_absent("k/trips.trips.xml", b"<routes/>", "application/xml")


@pytest.mark.parametrize("code", ["PreconditionFailed", "ConditionalRequestConflict"])
def test_put_412_or_409_raises_already_exists(s3: Any, code: str) -> None:
    client, stubber = s3
    status = 412 if code == "PreconditionFailed" else 409
    stubber.add_client_error("put_object", service_error_code=code, http_status_code=status)
    with pytest.raises(AlreadyExists):
        Boto3Blobs(client, BUCKET).put_if_absent("k/obj", b"x", "application/json")


def test_put_other_errors_propagate(s3: Any) -> None:
    client, stubber = s3
    stubber.add_client_error("put_object", service_error_code="AccessDenied", http_status_code=403)
    with pytest.raises(ClientError):
        Boto3Blobs(client, BUCKET).put_if_absent("k/obj", b"x", "application/json")


def test_delete_removes_the_key(s3: Any) -> None:
    client, stubber = s3
    stubber.add_response("delete_object", {}, {"Bucket": BUCKET, "Key": "k/obj"})
    Boto3Blobs(client, BUCKET).delete("k/obj")


# --- limits ---------------------------------------------------------------------------------

PREFIX = "/simtj/test/limits"
VALID = {
    "maxDemandTrips": "15000",
    "maxDemandWindowSeconds": "3600",
    "maxDemandBuildSeconds": "300",
    "maxUnroutableFraction": "0.05",
}


def stub_parameters(stubber: Stubber, values: dict[str, str], prefix: str = PREFIX) -> None:
    for name in PARAMETER_NAMES:
        if name not in values:
            stubber.add_client_error("get_parameter", service_error_code="ParameterNotFound")
            continue
        stubber.add_response(
            "get_parameter",
            {"Parameter": {"Name": f"{prefix}/{name}", "Value": values[name]}},
            {"Name": f"{prefix}/{name}"},
        )


@pytest.fixture
def ssm() -> Any:
    client = make_client("ssm")
    with Stubber(client) as stubber:
        yield client, stubber
        stubber.assert_no_pending_responses()


def test_load_limits_parses_the_four_parameters(ssm: Any) -> None:
    client, stubber = ssm
    stub_parameters(stubber, VALID)
    limits = load_limits(PREFIX, client)
    assert (
        limits.max_demand_trips,
        limits.max_demand_window_seconds,
        limits.max_demand_build_seconds,
        limits.max_unroutable_fraction,
    ) == (15000, 3600, 300, 0.05)


def test_trailing_slash_in_the_prefix_is_ignored(ssm: Any) -> None:
    client, stubber = ssm
    stub_parameters(stubber, VALID)
    assert load_limits(PREFIX + "/", client).max_demand_trips == 15000


@pytest.mark.parametrize("missing", PARAMETER_NAMES)
def test_missing_parameter_is_internal_error(ssm: Any, missing: str) -> None:
    client, stubber = ssm
    values = {k: v for k, v in VALID.items() if k != missing}
    # Stop at the first missing parameter: later ones are never read.
    for name in PARAMETER_NAMES:
        if name == missing:
            stubber.add_client_error("get_parameter", service_error_code="ParameterNotFound")
            break
        stubber.add_response(
            "get_parameter",
            {"Parameter": {"Name": f"{PREFIX}/{name}", "Value": values[name]}},
            {"Name": f"{PREFIX}/{name}"},
        )
    with pytest.raises(BuilderError) as caught:
        load_limits(PREFIX, client)
    assert caught.value.code == "INTERNAL_ERROR"


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("maxDemandTrips", "many"),
        ("maxDemandTrips", "nan"),
        ("maxDemandTrips", "inf"),
        ("maxDemandTrips", "1.5"),
        ("maxDemandTrips", "0"),
        ("maxDemandWindowSeconds", "-3600"),
        ("maxDemandBuildSeconds", ""),
        ("maxUnroutableFraction", "1.5"),
        ("maxUnroutableFraction", "-0.1"),
        ("maxUnroutableFraction", "nan"),
    ],
)
def test_non_numeric_or_out_of_range_value_is_internal_error(
    ssm: Any, name: str, value: str
) -> None:
    client, stubber = ssm
    stub_parameters(stubber, {**VALID, name: value})
    with pytest.raises(BuilderError) as caught:
        load_limits(PREFIX, client)
    assert caught.value.code == "INTERNAL_ERROR"


def test_empty_prefix_is_internal_error() -> None:
    with pytest.raises(BuilderError):
        load_limits("", make_client("ssm"))


def test_local_limits_are_the_a03_defaults() -> None:
    limits = local_limits()
    assert (
        limits.max_demand_trips,
        limits.max_demand_window_seconds,
        limits.max_demand_build_seconds,
        limits.max_unroutable_fraction,
    ) == (20000, 7200, 600, 0.02)
