"""AI Helper memory: namespaces, record listing and clearing (pure logic over a port).

Memory is context only. Records are never cited, never supply numbers and never widen what a
tool may read. Every record the Helper can see or delete lives under
``/simtj/helper/actors/<actorId>/`` where ``actorId`` is one (project, caller) pair
(``identity.actor_id``), so a record of another project or caller is unreachable by prefix.

Strategy namespace templates the AgentCore Memory resource must be created with (infra-agent):

- summary:    ``/simtj/helper/actors/{actorId}/summaries/{sessionId}/``
- semantic:   ``/simtj/helper/actors/{actorId}/semantic/``
- preference: ``/simtj/helper/actors/{actorId}/preferences/``
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Final, Literal, Protocol

from pydantic import MISSING
from simtj_contracts import (
    HelperMemoryClearRequest,
    HelperMemoryClearResponse,
    HelperMemoryListRequest,
    HelperMemoryListResponse,
)

from simtj_planning_agent.helper.sanitize import sanitize_text

type Kind = Literal["summary", "semantic", "preference"]

NAMESPACE_ROOT: Final = "/simtj/helper/actors"
KIND_SEGMENTS: Final[Mapping[str, str]] = {
    "summary": "summaries",
    "semantic": "semantic",
    "preference": "preferences",
}
STRATEGY_NAMESPACE_TEMPLATES: Final[Mapping[str, str]] = {
    "summary": f"{NAMESPACE_ROOT}/{{actorId}}/summaries/{{sessionId}}/",
    "semantic": f"{NAMESPACE_ROOT}/{{actorId}}/semantic/",
    "preference": f"{NAMESPACE_ROOT}/{{actorId}}/preferences/",
}
# Retrieval templates are formatted by the session manager with ``actorId`` only.
RETRIEVAL_NAMESPACE_TEMPLATES: Final[Mapping[str, str]] = {
    "summary": f"{NAMESPACE_ROOT}/{{actorId}}/summaries/",
    "semantic": f"{NAMESPACE_ROOT}/{{actorId}}/semantic/",
    "preference": f"{NAMESPACE_ROOT}/{{actorId}}/preferences/",
}
MAX_LIST_PAGE: Final = 50
MAX_CLEAR_RECORDS: Final = 2000
CLEAR_PAGE: Final = 100


def actor_prefix(actor: str) -> str:
    return f"{NAMESPACE_ROOT}/{actor}/"


def kind_prefix(actor: str, kind: str) -> str:
    return f"{actor_prefix(actor)}{KIND_SEGMENTS[kind]}/"


def kind_of(actor: str, namespaces: Sequence[str]) -> Kind | None:
    """The kind of a record from its namespaces; ``None`` when none is under this actor."""
    for kind, segment in KIND_SEGMENTS.items():
        prefix = f"{actor_prefix(actor)}{segment}/"
        if any(ns.startswith(prefix) for ns in namespaces):
            return kind  # type: ignore[return-value]
    return None


@dataclass(frozen=True, slots=True)
class RawRecord:
    record_id: str
    text: str
    namespaces: tuple[str, ...]
    created_at: datetime


@dataclass(frozen=True, slots=True)
class RecordPage:
    records: tuple[RawRecord, ...]
    next_token: str | None


class MemoryRecordsPort(Protocol):
    """Read and delete of long-term records. No write path exists on this port."""

    def list_records(
        self, namespace_prefix: str, *, max_results: int, next_token: str | None
    ) -> RecordPage: ...

    def get_record(self, record_id: str) -> RawRecord | None: ...

    def delete_record(self, record_id: str) -> bool: ...


def _iso(moment: datetime) -> str:
    utc = moment.astimezone(UTC)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


def list_memory(
    port: MemoryRecordsPort,
    request: HelperMemoryListRequest,
    actor: str,
    correlation_id: str,
) -> HelperMemoryListResponse:
    """One page of the caller's project memory, sanitized again on the way out."""
    kind = None if request.kind is MISSING else request.kind
    limit = MAX_LIST_PAGE if request.limit is MISSING else request.limit
    cursor = None if request.cursor is MISSING else request.cursor
    prefix = kind_prefix(actor, kind) if kind else actor_prefix(actor)
    page = port.list_records(prefix, max_results=limit, next_token=cursor)
    records = []
    for raw in page.records:
        record_kind = kind_of(actor, raw.namespaces)
        text = sanitize_text(raw.text).strip()[:1000]
        if record_kind is None or not text or (kind and record_kind != kind):
            continue  # not ours, or nothing safe left to show
        records.append(
            {
                "memoryId": raw.record_id,
                "kind": record_kind,
                "text": text,
                "createdAt": _iso(raw.created_at),
            }
        )
    return HelperMemoryListResponse.model_validate(
        {
            "projectId": request.project_id,
            "records": records[:MAX_LIST_PAGE],
            "nextCursor": page.next_token,
            "contextOnly": True,
            "disclosure": "AI",
            "correlationId": correlation_id,
        }
    )


def _owned(actor: str, record: RawRecord | None) -> bool:
    prefix = actor_prefix(actor)
    return record is not None and any(ns.startswith(prefix) for ns in record.namespaces)


def clear_memory(
    port: MemoryRecordsPort,
    request: HelperMemoryClearRequest,
    actor: str,
    correlation_id: str,
) -> HelperMemoryClearResponse:
    """Delete ALL the caller's project records, or the SELECTED ones that belong to them.

    A selected id that is missing or lives under another actor is skipped, never deleted, so
    the count never reveals whether another caller's record exists.
    """
    deleted = 0
    if request.scope == "SELECTED":
        ids = [] if request.record_ids is MISSING else list(dict.fromkeys(request.record_ids))
        for record_id in ids:
            if _owned(actor, port.get_record(record_id)) and port.delete_record(record_id):
                deleted += 1
    else:
        token: str | None = None
        while deleted < MAX_CLEAR_RECORDS:
            page = port.list_records(actor_prefix(actor), max_results=CLEAR_PAGE, next_token=token)
            for raw in page.records:
                if _owned(actor, raw) and port.delete_record(raw.record_id):
                    deleted += 1
            token = page.next_token
            if token is None or not page.records:
                break
    return HelperMemoryClearResponse.model_validate(
        {
            "projectId": request.project_id,
            "deletedCount": deleted,
            "correlationId": correlation_id,
        }
    )
