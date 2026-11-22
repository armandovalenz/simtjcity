"""Daily AI-request counter decisions (Requirements 9.1, 9.2, 9.5; design PA-16).

The counter is keyed by Caller_Subject and UTC date only (9.5). The admission transaction
holds four entries in a fixed order; a cancellation reason at index ``i`` names the cause.
Pure: the instant is a parameter.
"""

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Final, Literal

COUNTER_TTL_SECONDS: Final = 2 * 86_400  # 2 days

# Transaction entry order (PA-16, design "admit").
ENTRY_COUNTER: Final = 0
ENTRY_PLANNING_REQUEST: Final = 1
ENTRY_IDEMPOTENCY: Final = 2
ENTRY_PROJECT_CHECK: Final = 3

# UpdateItem for the counter: increment unless the daily limit is reached.
COUNTER_UPDATE_EXPRESSION: Final = "ADD requestCount :one SET expiresAt = :expiresAt"
COUNTER_CONDITION_EXPRESSION: Final = "attribute_not_exists(requestCount) OR requestCount < :max"

type AdmissionOutcome = Literal[
    "RATE_LIMITED", "IDEMPOTENCY_RECHECK", "PROJECT_DELETING", "SERVICE_UNAVAILABLE"
]

CANCELLED_CONDITION: Final = "ConditionalCheckFailed"


def utc_date(now: datetime) -> str:
    """The UTC calendar date ``yyyy-mm-dd`` of an aware instant."""
    if now.tzinfo is None:
        raise ValueError("naive datetime")
    return now.astimezone(UTC).strftime("%Y-%m-%d")


def counter_key(sub: str, now: datetime) -> dict[str, str]:
    """``AIRATE#<sub>`` / ``DAY#<yyyy-mm-dd>``: only the subject and the UTC date (9.5)."""
    return {"PK": f"AIRATE#{sub}", "SK": f"DAY#{utc_date(now)}"}


def counter_expires_at(now: datetime) -> int:
    """TTL epoch seconds, two days after ``now``."""
    return int(now.timestamp()) + COUNTER_TTL_SECONDS


def admission_outcome(cancellation_reasons: Sequence[str | None]) -> AdmissionOutcome:
    """Map the cancelled entry of a failed admission transaction to its outcome.

    ``cancellation_reasons`` has one element per entry: ``None`` (or an empty marker) for an
    entry that did not fail, ``ConditionalCheckFailed`` for a failed condition. The first
    failed entry in order decides. A failure on the planning-request entry itself, or no
    identifiable condition failure, is ``SERVICE_UNAVAILABLE`` (503, nothing was written).
    """
    for index, reason in enumerate(cancellation_reasons):
        if reason != CANCELLED_CONDITION:
            continue
        if index == ENTRY_COUNTER:
            return "RATE_LIMITED"
        if index == ENTRY_IDEMPOTENCY:
            return "IDEMPOTENCY_RECHECK"
        if index == ENTRY_PROJECT_CHECK:
            return "PROJECT_DELETING"
        return "SERVICE_UNAVAILABLE"
    return "SERVICE_UNAVAILABLE"
