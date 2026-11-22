"""Ports (Protocols) and neutral write shapes for the Evaluation_API and Evaluation_Worker.

No AWS import lives here. The in-memory fakes (``testing/fakes.py``) and the boto3 adapters
(``api/store.py``) implement the same ports, so every handler test runs against the real handler
code with no AWS call. Time and IDs come through ``Clock`` and ``IdSource`` (module checklist).
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

Item = dict[str, Any]


class ConditionFailed(Exception):  # noqa: N818 - mirrors ConditionalCheckFailedException
    """A conditional single-item write did not meet its condition."""


class TransactionCancelled(Exception):  # noqa: N818 - mirrors TransactionCanceledException
    """``reasons[i]`` is ``None`` for entry ``i`` that passed, else a cancellation code."""

    def __init__(self, reasons: Sequence[str | None]) -> None:
        super().__init__("transaction cancelled")
        self.reasons: tuple[str | None, ...] = tuple(reasons)


class ObjectExists(Exception):  # noqa: N818 - mirrors S3 412 PreconditionFailed
    """``PutObject`` with ``If-None-Match: *`` found an existing object."""


class StoreUnavailable(Exception):  # noqa: N818 - any non-condition store failure
    """A store or artifact call failed for a reason other than a condition."""


@dataclass(frozen=True)
class Put:
    """``Put`` entry. ``if_absent`` is ``attribute_not_exists(PK)`` (and ``SK``)."""

    item: Item
    if_absent: bool = True
    # Idempotency_Record: an expired record that DynamoDB has not yet swept may be replaced.
    replace_expired_at: int | None = None


@dataclass(frozen=True)
class Update:
    """``Update`` entry: ``SET`` the given values when ``status`` is one of ``expect_status``."""

    pk: str
    sk: str
    values: Mapping[str, Any]
    expect_status: tuple[str, ...] | None = None


@dataclass(frozen=True)
class ProjectCheck:
    """``ConditionCheck`` that the Project item exists and is not ``deleting`` (EA-22)."""

    project_id: str


TransactEntry = Put | Update | ProjectCheck


class EvaluationStore(Protocol):
    def get_item(self, pk: str, sk: str) -> Item | None: ...

    def put_item(self, item: Item, *, if_absent: bool = True) -> None: ...

    def update_item(
        self,
        pk: str,
        sk: str,
        values: Mapping[str, Any],
        *,
        expect_status: tuple[str, ...] | None = None,
    ) -> None: ...

    def query_prefix(
        self, pk: str, sk_prefix: str, *, limit: int, ascending: bool = True
    ) -> list[Item]: ...

    def transact_write(self, entries: Sequence[TransactEntry]) -> None: ...


class ArtifactReader(Protocol):
    def get(self, key: str) -> bytes | None: ...


class ArtifactStore(ArtifactReader, Protocol):
    def put_if_absent(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None: ...


class WorkerInvoker(Protocol):
    def invoke_async(self, event: Mapping[str, str]) -> None: ...


class Clock(Protocol):
    def now(self) -> datetime: ...

    def now_iso(self) -> str: ...


class IdSource(Protocol):
    def request_id(self) -> str: ...

    def report_id(self) -> str: ...

    def correlation_id(self) -> str: ...
