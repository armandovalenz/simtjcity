"""Ports between the pure core and AWS (design "Planning_API", "Planning_Worker").

Handlers and admission logic see only these small protocols. Production adapters live in
``api/store.py`` (boto3) and ``worker/invoke.py``; the in-memory fakes in ``testing/fakes.py``
implement the same protocols, so handler logic is property-tested with no AWS call.

Conditions are structured values, not expression strings. The boto3 adapter renders them to
DynamoDB condition expressions and the fake evaluates them directly, which keeps the two honest
about the same small set of conditions this package ever needs.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal, Protocol

# --------------------------------------------------------------------------- time and IDs


class Clock(Protocol):
    def now(self) -> datetime: ...


class IdSource(Protocol):
    def request_id(self) -> str: ...

    def correlation_id(self) -> str: ...

    def proposal_id(self) -> str: ...


# --------------------------------------------------------------------------- DynamoDB


@dataclass(frozen=True, slots=True)
class Cond:
    """One DynamoDB condition. ``kind`` selects the expression; the other fields are inputs."""

    kind: Literal[
        "not_exists",  # attribute_not_exists(PK)
        "attr_eq",  # attr = value
        "attr_in",  # attr IN values
        "counter_below",  # attribute_not_exists(requestCount) OR requestCount < value
        "not_exists_or_expired",  # attribute_not_exists(PK) OR expiresAt < value (epoch seconds)
        "project_not_deleting",  # attribute_exists(PK) AND (no deleting OR deleting <> true)
    ]
    attr: str | None = None
    value: Any = None


NOT_EXISTS = Cond("not_exists")
PROJECT_NOT_DELETING = Cond("project_not_deleting")


@dataclass(frozen=True, slots=True)
class Put:
    item: Mapping[str, Any]
    condition: Cond | None = None


@dataclass(frozen=True, slots=True)
class Update:
    """``SET`` the ``set`` attributes and ``ADD`` the ``add`` counters (item may be new)."""

    key: Mapping[str, str]
    set: Mapping[str, Any] = field(default_factory=dict)
    add: Mapping[str, int] = field(default_factory=dict)
    condition: Cond | None = None


@dataclass(frozen=True, slots=True)
class Check:
    key: Mapping[str, str]
    condition: Cond


type WriteEntry = Put | Update | Check


class ConditionFailed(Exception):
    """A single conditional write did not satisfy its condition."""


class TransactionCancelled(Exception):
    """A ``TransactWriteItems`` was cancelled. ``reasons`` has one element per entry."""

    def __init__(self, reasons: Sequence[str | None]) -> None:
        super().__init__("transaction cancelled")
        self.reasons: tuple[str | None, ...] = tuple(reasons)


class StoreUnavailable(Exception):
    """The table could not be reached or rejected the call for a reason other than a condition."""


class PlanningStore(Protocol):
    def get(self, pk: str, sk: str) -> dict[str, Any] | None: ...

    def put(self, entry: Put) -> None: ...

    def update(self, entry: Update) -> None: ...

    def transact(self, entries: Sequence[WriteEntry]) -> None: ...


# --------------------------------------------------------------------------- S3


class ArtifactMissing(Exception):
    pass


class ArtifactExists(Exception):
    """``If-None-Match: *`` failed: the key already holds an object."""


class ArtifactWriteFailed(Exception):
    pass


class ArtifactReader(Protocol):
    def get(self, key: str) -> bytes: ...


class ArtifactStore(ArtifactReader, Protocol):
    def put_if_absent(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None: ...


# --------------------------------------------------------------------------- SSM and Lambda


class LimitsUnavailable(Exception):
    """The Limits_Parameters value is missing, non-numeric or unreadable (9.4)."""


class LimitsReader(Protocol):
    def max_ai_requests_per_user_per_day(self) -> int: ...


class WorkerInvokeFailed(Exception):
    pass


class WorkerInvoker(Protocol):
    def invoke_async(self, event: Mapping[str, Any]) -> None: ...
