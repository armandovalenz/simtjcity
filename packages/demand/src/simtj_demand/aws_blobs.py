"""boto3 ``Blobs`` over the Artifact_Bucket (task 12.2, design "Artifact_Bucket objects").

Every upload uses ``IfNoneMatch="*"``, so an immutable key is never overwritten; a 412 (or a 409
conflict on a concurrent write) raises ``AlreadyExists``. A missing key on ``get`` raises
``KeyError``, as the ``Blobs`` port requires. Bucket name from ``ARTIFACT_BUCKET``; the region is
never hardcoded. Unit tests drive this adapter through ``botocore.stub.Stubber`` only.
"""

from __future__ import annotations

import os
from typing import Any, Final

from botocore.exceptions import ClientError

from simtj_demand.errors import BuilderError
from simtj_demand.ports import AlreadyExists

ARTIFACT_BUCKET_ENV: Final = "ARTIFACT_BUCKET"
_MISSING_CODES: Final[frozenset[str]] = frozenset({"NoSuchKey", "404"})
_EXISTS_CODES: Final[frozenset[str]] = frozenset(
    {"PreconditionFailed", "412", "ConditionalRequestConflict", "409"}
)


def _code(error: ClientError) -> str:
    return str(error.response.get("Error", {}).get("Code", ""))


class Boto3Blobs:
    """``Blobs`` over S3."""

    def __init__(self, client: Any = None, bucket: str | None = None) -> None:
        if bucket is None:
            bucket = os.environ.get(ARTIFACT_BUCKET_ENV)
        if not bucket:
            raise BuilderError("INTERNAL_ERROR")
        if client is None:
            import boto3  # noqa: PLC0415 - imported lazily so unit tests need no AWS setup

            client = boto3.client("s3", region_name=os.environ.get("AWS_REGION"))
        self._client = client
        self._bucket = bucket

    def get(self, key: str) -> bytes:
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=key)
        except ClientError as error:
            if _code(error) in _MISSING_CODES:
                raise KeyError(key) from None
            raise
        return bytes(response["Body"].read())

    def put_if_absent(self, key: str, body: bytes, content_type: str) -> None:
        try:
            self._client.put_object(
                Bucket=self._bucket,
                Key=key,
                Body=body,
                ContentType=content_type,
                IfNoneMatch="*",
            )
        except ClientError as error:
            if _code(error) in _EXISTS_CODES:
                raise AlreadyExists(key) from None
            raise

    def delete(self, key: str) -> None:
        self._client.delete_object(Bucket=self._bucket, Key=key)
