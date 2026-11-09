"""S3, DynamoDB and SSM ports of the Network_Preparer, with boto3 adapters.

The preparer depends only on the ``Protocol`` ports, so tests inject in-memory fakes and never
touch AWS. The adapters create plain boto3 clients: endpoints come from the standard
``AWS_ENDPOINT_URL_*`` variables that boto3 reads itself, with no code branch for emulators.
Every S3 put sends ``IfNoneMatch='*'``; HTTP 412 and 409 mean "key exists".
"""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from typing import Any, Protocol

import boto3
from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError

_KEY_EXISTS_CODES = frozenset({"PreconditionFailed", "ConditionalRequestConflict", "412", "409"})
_NOT_FOUND_CODES = frozenset({"NoSuchKey", "404", "NotFound"})


class KeyExists(Exception):
    """An immutable object already exists at the key (S3 412 or 409)."""


class ConditionFailed(Exception):
    """A DynamoDB conditional write was rejected by its condition."""


class ParameterNotFound(Exception):
    """An SSM parameter does not exist."""


class BlobPort(Protocol):
    def get(self, key: str) -> bytes | None: ...

    def put_immutable(self, key: str, data: bytes, content_type: str) -> None:
        """Write ``data``; raise ``KeyExists`` when the key is already taken."""
        ...


class DbPort(Protocol):
    def get_item(self, pk: str, sk: str) -> dict[str, Any] | None:
        """Consistent read of one item, or ``None``."""
        ...

    def guarded_update(
        self,
        pk: str,
        sk: str,
        *,
        status_in: Sequence[str],
        set_values: Mapping[str, Any],
        remove: Sequence[str] = (),
    ) -> None:
        """``UpdateItem`` with ``#status IN (status_in)``; raise ``ConditionFailed`` otherwise."""
        ...


class ParamsPort(Protocol):
    def get(self, name: str) -> str:
        """Value of an SSM parameter; raise ``ParameterNotFound`` when absent."""
        ...


def _code(error: ClientError) -> str:
    return str(error.response.get("Error", {}).get("Code", ""))


class S3Blob:
    def __init__(self, bucket: str, client: Any | None = None) -> None:
        self._bucket = bucket
        self._client = client if client is not None else boto3.client("s3")

    def get(self, key: str) -> bytes | None:
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=key)
        except ClientError as error:
            if _code(error) in _NOT_FOUND_CODES:
                return None
            raise
        return bytes(response["Body"].read())

    def put_immutable(self, key: str, data: bytes, content_type: str) -> None:
        try:
            self._client.put_object(
                Bucket=self._bucket,
                Key=key,
                Body=data,
                ContentType=content_type,
                IfNoneMatch="*",
            )
        except ClientError as error:
            if _code(error) in _KEY_EXISTS_CODES:
                raise KeyExists(key) from error
            raise


class DynamoDb:
    def __init__(self, table: str, client: Any | None = None) -> None:
        self._table = table
        self._client = client if client is not None else boto3.client("dynamodb")
        self._ser = TypeSerializer()
        self._de = TypeDeserializer()

    def get_item(self, pk: str, sk: str) -> dict[str, Any] | None:
        response = self._client.get_item(
            TableName=self._table,
            Key={"PK": {"S": pk}, "SK": {"S": sk}},
            ConsistentRead=True,
        )
        item = response.get("Item")
        if item is None:
            return None
        return {k: self._de.deserialize(v) for k, v in item.items()}

    def guarded_update(
        self,
        pk: str,
        sk: str,
        *,
        status_in: Sequence[str],
        set_values: Mapping[str, Any],
        remove: Sequence[str] = (),
    ) -> None:
        names: dict[str, str] = {"#status": "status"}
        values: dict[str, Any] = {}
        sets: list[str] = []
        for index, (name, value) in enumerate(sorted(set_values.items())):
            names[f"#s{index}"] = name
            values[f":v{index}"] = self._ser.serialize(value)
            sets.append(f"#s{index} = :v{index}")
        removes: list[str] = []
        for index, name in enumerate(sorted(remove)):
            names[f"#r{index}"] = name
            removes.append(f"#r{index}")
        sources: list[str] = []
        for index, source in enumerate(status_in):
            values[f":src{index}"] = {"S": source}
            sources.append(f":src{index}")
        expression = "SET " + ", ".join(sets)
        if removes:
            expression += " REMOVE " + ", ".join(removes)
        try:
            self._client.update_item(
                TableName=self._table,
                Key={"PK": {"S": pk}, "SK": {"S": sk}},
                UpdateExpression=expression,
                ConditionExpression=f"#status IN ({', '.join(sources)})",
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
            )
        except ClientError as error:
            if _code(error) == "ConditionalCheckFailedException":
                raise ConditionFailed(f"{pk}/{sk}") from error
            raise


class SsmParams:
    def __init__(self, client: Any | None = None) -> None:
        self._client = client if client is not None else boto3.client("ssm")

    def get(self, name: str) -> str:
        try:
            response = self._client.get_parameter(Name=name)
        except ClientError as error:
            if _code(error) == "ParameterNotFound":
                raise ParameterNotFound(name) from error
            raise
        return str(response["Parameter"]["Value"])


def adapters_from_environ(
    environ: Mapping[str, str] | None = None,
) -> tuple[S3Blob, DynamoDb, SsmParams]:
    """Build the three adapters from ``ARTIFACT_BUCKET`` and ``PROJECTS_TABLE``."""
    env = os.environ if environ is None else environ
    return S3Blob(env["ARTIFACT_BUCKET"]), DynamoDb(env["PROJECTS_TABLE"]), SsmParams()
