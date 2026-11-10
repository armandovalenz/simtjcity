"""AWS adapters for the runner ports.

``DynamoRunStatusStore`` is the DynamoDB ``RunStatusStore``: the runner's side of the
Transition_Function. It only exposes what the runner may do: transitions through
``transition.transition`` (conditional, monotonic) and a cancel-requested read.
"""

from __future__ import annotations

import json
import os
import urllib.request
from collections.abc import Callable, Mapping
from typing import Any

from simtj_runner.logging import JsonLogger
from simtj_runner.ports import EventSink, ObjectExists, ObjectMissing
from simtj_runner.transition import (
    AlreadyApplied,
    Applied,
    DynamoClient,
    TransitionRequest,
    read_run,
    run_key,
    serialize_item,
    transition,
)


class DynamoRunStatusStore:
    """``RunStatusStore`` over a boto3 DynamoDB client (design "Status write ownership")."""

    def __init__(
        self,
        *,
        client: DynamoClient,
        table: str,
        now_iso: Callable[[], str],
        events: EventSink,
        log: JsonLogger,
    ) -> None:
        self._client = client
        self._table = table
        self._now_iso = now_iso
        self._events = events
        self._log = log

    def transition(
        self,
        run_id: str,
        from_status: str,
        to_status: str,
        correlation_id: str,
        fields: Mapping[str, Any] | None = None,
    ) -> str:
        outcome = transition(
            client=self._client,
            table=self._table,
            now_iso=self._now_iso,
            events=self._events,
            log=self._log,
            req=TransitionRequest(
                run_id=run_id,
                from_status=from_status,
                to_status=to_status,
                correlation_id=correlation_id,
                set=dict(fields or {}),
            ),
        )
        if isinstance(outcome, Applied):
            return "APPLIED"
        if isinstance(outcome, AlreadyApplied):
            return "ALREADY_APPLIED"
        return "REJECTED"

    def is_cancel_requested(self, run_id: str) -> bool:
        run = read_run(self._client, self._table, run_id)
        if run is None:
            return False
        return "cancelRequestedAt" in run or run.get("status") == "CANCELLED"

    def record_result_manifest_checksum(self, run_id: str, checksum: str) -> bool:
        """``SET resultManifestChecksum`` conditional on ``status = RUNNING`` (SL-9)."""
        try:
            self._client.update_item(
                TableName=self._table,
                Key=serialize_item(run_key(run_id)),
                UpdateExpression="SET resultManifestChecksum = :c",
                ConditionExpression="#s = :running",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues=serialize_item({":c": checksum, ":running": "RUNNING"}),
            )
        except self._client.exceptions.ConditionalCheckFailedException:
            return False
        return True


class S3BlobStore:
    """``BlobStore`` over a boto3 S3 client. Writes carry ``If-None-Match: *`` and the
    ``correlation-id`` metadata (2.5, 13.5)."""

    def __init__(self, client: Any, bucket: str) -> None:
        self._client = client
        self._bucket = bucket

    def get(self, key: str) -> bytes:
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=key)
        except self._client.exceptions.NoSuchKey:
            raise ObjectMissing from None
        return bytes(response["Body"].read())

    def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
        try:
            self._client.put_object(
                Bucket=self._bucket,
                Key=key,
                Body=body,
                ContentType=content_type,
                IfNoneMatch="*",
                Metadata={"correlation-id": correlation_id},
            )
        except self._client.exceptions.ClientError as error:
            code = str(error.response.get("Error", {}).get("Code", ""))
            if code in {"PreconditionFailed", "412"}:
                raise ObjectExists from None
            raise

    def exists(self, key: str) -> bool:
        try:
            self._client.head_object(Bucket=self._bucket, Key=key)
        except self._client.exceptions.ClientError:
            return False
        return True


def ecs_task_arn(timeout_seconds: float = 2.0) -> str | None:
    """``TaskARN`` from the ECS task metadata endpoint v4, or ``None`` outside ECS (9.6)."""
    base = os.environ.get("ECS_CONTAINER_METADATA_URI_V4")
    if not base:
        return None
    try:
        with urllib.request.urlopen(base + "/task", timeout=timeout_seconds) as response:  # noqa: S310
            arn = json.loads(response.read()).get("TaskARN")
    except (OSError, ValueError):
        return None
    return arn if isinstance(arn, str) else None
