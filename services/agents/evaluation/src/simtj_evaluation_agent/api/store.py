"""boto3 adapters for the store, artifact and worker-invoke ports (tasks 10.16 and 11.5).

Clients are passed in, created by the handler without a region literal. Every non-condition
failure becomes ``StoreUnavailable`` so no AWS error text reaches a response or a log (9.7).
"""

from collections.abc import Mapping, Sequence
from decimal import Decimal
from typing import Any, Final

from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError

from simtj_evaluation_agent.contracts import canonical_json
from simtj_evaluation_agent.items import project_not_deleting_check
from simtj_evaluation_agent.keys import project_pk
from simtj_evaluation_agent.ports import (
    ConditionFailed,
    Item,
    ObjectExists,
    Put,
    StoreUnavailable,
    TransactEntry,
    TransactionCancelled,
    Update,
)

_SERIALIZER: Final = TypeSerializer()
_DESERIALIZER: Final = TypeDeserializer()
_CONDITION_CODES: Final = frozenset({"ConditionalCheckFailedException"})
_NOT_EXISTS: Final = "attribute_not_exists(PK) AND attribute_not_exists(SK)"


def _plain(value: Any) -> Any:
    """Floats become ``Decimal`` (the serializer refuses ``float``); everything else is kept."""
    if isinstance(value, float):
        return Decimal(repr(value))
    if isinstance(value, Mapping):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_plain(v) for v in value]
    return value


def to_attribute(value: Any) -> dict[str, Any]:
    return _SERIALIZER.serialize(_plain(value))


def to_attributes(item: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    return {name: to_attribute(value) for name, value in item.items()}


def _from_attributes(raw: Mapping[str, Any]) -> Item:
    out: Item = {}
    for name, attribute in raw.items():
        value = _DESERIALIZER.deserialize(attribute)
        out[name] = _restore(value)
    return out


def _restore(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, Mapping):
        return {k: _restore(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_restore(v) for v in value]
    return value


def _key(pk: str, sk: str) -> dict[str, dict[str, Any]]:
    return {"PK": {"S": pk}, "SK": {"S": sk}}


def _is_condition_failure(error: ClientError) -> bool:
    return error.response.get("Error", {}).get("Code") in _CONDITION_CODES


def update_expression(
    values: Mapping[str, Any], expect_status: tuple[str, ...] | None
) -> dict[str, Any]:
    """``SET`` expression with attribute-name placeholders, and the status condition."""
    names = {f"#a{i}": name for i, name in enumerate(values)}
    attrs = {f":v{i}": to_attribute(v) for i, v in enumerate(values.values())}
    params: dict[str, Any] = {
        "UpdateExpression": "SET " + ", ".join(f"#a{i} = :v{i}" for i in range(len(values))),
    }
    condition = "attribute_exists(PK)"
    if expect_status:
        names["#status"] = "status"
        statuses = {f":s{i}": {"S": s} for i, s in enumerate(expect_status)}
        attrs.update(statuses)
        condition += f" AND #status IN ({', '.join(statuses)})"
    params["ConditionExpression"] = condition
    params["ExpressionAttributeNames"] = names
    params["ExpressionAttributeValues"] = attrs
    return params


class BotoEvaluationStore:
    def __init__(self, client: Any, table_name: str) -> None:
        self._client = client
        self._table = table_name

    def get_item(self, pk: str, sk: str) -> Item | None:
        try:
            response = self._client.get_item(
                TableName=self._table, Key=_key(pk, sk), ConsistentRead=True
            )
        except ClientError as error:
            raise StoreUnavailable("get_item") from error
        raw = response.get("Item")
        return _from_attributes(raw) if raw else None

    def put_item(self, item: Item, *, if_absent: bool = True) -> None:
        params: dict[str, Any] = {"TableName": self._table, "Item": to_attributes(item)}
        if if_absent:
            params["ConditionExpression"] = _NOT_EXISTS
        try:
            self._client.put_item(**params)
        except ClientError as error:
            if _is_condition_failure(error):
                raise ConditionFailed("put_item") from error
            raise StoreUnavailable("put_item") from error

    def update_item(
        self,
        pk: str,
        sk: str,
        values: Mapping[str, Any],
        *,
        expect_status: tuple[str, ...] | None = None,
    ) -> None:
        try:
            self._client.update_item(
                TableName=self._table,
                Key=_key(pk, sk),
                **update_expression(values, expect_status),
            )
        except ClientError as error:
            if _is_condition_failure(error):
                raise ConditionFailed("update_item") from error
            raise StoreUnavailable("update_item") from error

    def query_prefix(
        self, pk: str, sk_prefix: str, *, limit: int, ascending: bool = True
    ) -> list[Item]:
        try:
            response = self._client.query(
                TableName=self._table,
                KeyConditionExpression="PK = :pk AND begins_with(SK, :prefix)",
                ExpressionAttributeValues={":pk": {"S": pk}, ":prefix": {"S": sk_prefix}},
                ScanIndexForward=ascending,
                Limit=limit,
                ConsistentRead=True,
            )
        except ClientError as error:
            raise StoreUnavailable("query") from error
        return [_from_attributes(i) for i in response.get("Items", [])]

    def _transact_item(self, entry: TransactEntry) -> dict[str, Any]:
        if isinstance(entry, Put):
            put: dict[str, Any] = {"TableName": self._table, "Item": to_attributes(entry.item)}
            if entry.if_absent and entry.replace_expired_at is not None:
                put["ConditionExpression"] = "attribute_not_exists(PK) OR expiresAt <= :now"
                put["ExpressionAttributeValues"] = {":now": to_attribute(entry.replace_expired_at)}
            elif entry.if_absent:
                put["ConditionExpression"] = _NOT_EXISTS
            return {"Put": put}
        if isinstance(entry, Update):
            return {
                "Update": {
                    "TableName": self._table,
                    "Key": _key(entry.pk, entry.sk),
                    **update_expression(entry.values, entry.expect_status),
                }
            }
        check = project_not_deleting_check(entry.project_id)
        return {
            "ConditionCheck": {
                "TableName": self._table,
                "Key": _key(project_pk(entry.project_id), "META"),
                "ConditionExpression": check["ConditionExpression"],
                "ExpressionAttributeValues": {":true": {"BOOL": True}},
            }
        }

    def transact_write(self, entries: Sequence[TransactEntry]) -> None:
        try:
            self._client.transact_write_items(
                TransactItems=[self._transact_item(e) for e in entries]
            )
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") == "TransactionCanceledException":
                reasons = [
                    None if r.get("Code") in (None, "None") else r["Code"]
                    for r in error.response.get("CancellationReasons", [])
                ]
                raise TransactionCancelled(reasons) from error
            raise StoreUnavailable("transact_write") from error


class S3ArtifactReader:
    def __init__(self, client: Any, bucket: str) -> None:
        self._client = client
        self._bucket = bucket

    def get(self, key: str) -> bytes | None:
        try:
            return self._client.get_object(Bucket=self._bucket, Key=key)["Body"].read()
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                return None
            raise StoreUnavailable("get_object") from error


class S3ArtifactStore(S3ArtifactReader):
    """``PutObject`` with ``If-None-Match: *`` (7.2) and the one self-cleanup ``DeleteObject``."""

    def put_if_absent(self, key: str, body: bytes) -> None:
        try:
            self._client.put_object(
                Bucket=self._bucket,
                Key=key,
                Body=body,
                ContentType="application/json",
                IfNoneMatch="*",
            )
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in ("PreconditionFailed", "412"):
                raise ObjectExists(key) from error
            raise StoreUnavailable("put_object") from error

    def delete(self, key: str) -> None:
        try:
            self._client.delete_object(Bucket=self._bucket, Key=key)
        except ClientError as error:
            raise StoreUnavailable("delete_object") from error


class LambdaWorkerInvoker:
    """``InvocationType='Event'``: the worker never blocks the 202 (1.11)."""

    def __init__(self, client: Any, function_name: str) -> None:
        self._client = client
        self._function = function_name

    def invoke_async(self, event: Mapping[str, str]) -> None:
        try:
            self._client.invoke(
                FunctionName=self._function,
                InvocationType="Event",
                Payload=canonical_json(dict(event)).encode("utf-8"),
            )
        except ClientError as error:
            raise StoreUnavailable("invoke") from error
