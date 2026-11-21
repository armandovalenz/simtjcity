"""Side-effect ports of the orchestrator (design "Orchestrator and persistence").

The orchestrator receives every side effect through these protocols so tests can run it against
in-memory fakes. This module performs no I/O itself.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any, Protocol


class _Remove:
    """Marker for a DynamoDB ``REMOVE`` clause. A ``Store`` rejects it (``SET`` only).

    A ``REMOVE`` or a full ``PutItem`` on the Demand_Build would drop ``ProjectItemsPK`` (GP-21).
    """

    def __repr__(self) -> str:
        return "REMOVE"


REMOVE = _Remove()


class AlreadyExists(Exception):  # noqa: N818 - name fixed by the design
    """Raised by ``Blobs.put_if_absent`` when the key already exists (immutable keys)."""


class PublishResult(StrEnum):
    """Outcome of ``Store.transact_publish``."""

    PUBLISHED = "PUBLISHED"
    CLAIM_EXISTS = "CLAIM_EXISTS"
    BUILD_NOT_ACTIVE = "BUILD_NOT_ACTIVE"
    PROJECT_DELETING = "PROJECT_DELETING"


@dataclass(frozen=True)
class StatusUpdate:
    """A guarded Demand_Build status change (``SET`` expressions only, never ``REMOVE``)."""

    pk: str
    sk: str
    to: str
    sources: Sequence[str]
    set_: dict[str, Any] = field(default_factory=dict)


class Store(Protocol):
    """Projects_Table."""

    def get_item(self, pk: str, sk: str) -> dict[str, Any] | None: ...

    def update_status(
        self, pk: str, sk: str, to: str, sources: Sequence[str], set_: dict[str, Any]
    ) -> bool: ...

    def transact_publish(
        self, pointer: dict[str, Any], claim: dict[str, Any], build_update: StatusUpdate
    ) -> PublishResult: ...

    def put_if_absent(self, item: dict[str, Any]) -> bool: ...

    def swap_attribute(
        self, pk: str, sk: str, name: str, expected: dict[str, Any], new: dict[str, Any]
    ) -> bool:
        """``SET name = new`` when the map attribute ``name`` equals ``expected`` (one writer wins).

        Used only for ``StudyArea.defaultDemand`` (D-15, requirement 30). ``False`` when the
        comparison fails or the item does not exist.
        """
        ...


class Blobs(Protocol):
    """Artifact_Bucket."""

    def get(self, key: str) -> bytes:
        """The object bytes; raises ``KeyError`` when the key does not exist."""
        ...

    def put_if_absent(self, key: str, body: bytes, content_type: str) -> None:
        """Write with ``If-None-Match: *``; raises ``AlreadyExists``."""
        ...

    def delete(self, key: str) -> None: ...


class Clock(Protocol):
    """Wall clock and monotonic clock, both injected."""

    def now(self) -> str:
        """UTC timestamp in the contract form ``YYYY-MM-DDTHH:MM:SS.mmmZ``."""
        ...

    def monotonic(self) -> float:
        """Monotonic seconds, for durations and deadlines."""
        ...


class IdSource(Protocol):
    """Source of generated identifiers."""

    def new_demand_revision_id(self) -> str:
        """``demand-`` + lowercase ULID."""
        ...

    def new_correlation_id(self) -> str:
        """UUID v4 string."""
        ...


class Logger(Protocol):
    """Structured logger; messages come from the fixed catalogue in ``logging.py``."""

    def log(self, level: str, message: str, **fields: Any) -> None: ...
