"""boto3 adapter of ``MemoryRecordsPort`` (live path, never run by the test suite).

Uses the AgentCore Memory data plane only: ``ListMemoryRecords``, ``GetMemoryRecord``,
``DeleteMemoryRecord`` and, for the recommendation pointer, ``CreateEvent`` (the only write;
the runtime role already holds it). There is no retrieve call here. The unit tests drive it
through ``botocore.stub.Stubber``.
"""

from datetime import UTC, datetime
from typing import Any

from botocore.exceptions import ClientError

from simtj_planning_agent.helper.memory import RawRecord, RecordPage

_NOT_FOUND = {"ResourceNotFoundException"}


def _raw(summary: dict[str, Any]) -> RawRecord:
    content = summary.get("content") or {}
    created = summary.get("createdAt")
    return RawRecord(
        record_id=str(summary["memoryRecordId"]),
        text=str(content.get("text", "")),
        namespaces=tuple(str(ns) for ns in summary.get("namespaces", ())),
        created_at=created if isinstance(created, datetime) else datetime.fromtimestamp(0, UTC),
    )


class BotoMemoryRecords:
    def __init__(self, client: Any, memory_id: str) -> None:
        self._client = client
        self._memory_id = memory_id

    def list_records(
        self, namespace_prefix: str, *, max_results: int, next_token: str | None
    ) -> RecordPage:
        args: dict[str, Any] = {
            "memoryId": self._memory_id,
            "namespace": namespace_prefix,
            "maxResults": max_results,
        }
        if next_token:
            args["nextToken"] = next_token
        out = self._client.list_memory_records(**args)
        return RecordPage(
            tuple(_raw(s) for s in out.get("memoryRecordSummaries", ())),
            out.get("nextToken"),
        )

    def write_event(self, *, actor: str, session_id: str, text: str, token: str) -> None:
        """``CreateEvent`` with one text event. ``token`` makes a replay a no-op (idempotent)."""
        self._client.create_event(
            memoryId=self._memory_id,
            actorId=actor,
            sessionId=session_id,
            eventTimestamp=datetime.now(UTC),
            payload=[{"conversational": {"content": {"text": text}, "role": "OTHER"}}],
            clientToken=token[:64],
        )

    def get_record(self, record_id: str) -> RawRecord | None:
        try:
            out = self._client.get_memory_record(memoryId=self._memory_id, memoryRecordId=record_id)
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in _NOT_FOUND:
                return None
            raise
        return _raw(out["memoryRecord"])

    def delete_record(self, record_id: str) -> bool:
        try:
            self._client.delete_memory_record(memoryId=self._memory_id, memoryRecordId=record_id)
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in _NOT_FOUND:
                return False
            raise
        return True
