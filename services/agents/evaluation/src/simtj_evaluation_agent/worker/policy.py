"""Retry policy and failure mapping (task 7.1, Requirement 9, 10.3, EA-14).

At most ``MAX_ATTEMPTS`` attempts in total. The first accepted output persists. Inputs that
would not change on a retry (``EVIDENCE_MISMATCH``, ``COMPARISON_TOO_LARGE``,
``VERSION_SKEW``) never retry.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from simtj_evaluation_agent.contracts import ContractIssues, ErrorEnvelope, to_error_envelope
from simtj_evaluation_agent.limits import MAX_ATTEMPTS

# Mirrors EVALUATION_FAILURE_CATEGORIES (gap A-02: not yet in simtj_contracts).
FAILURE_CATEGORIES: Final = (
    "ATTEMPT_TIMEOUT",
    "THROTTLED",
    "MODEL_ERROR",
    "TOOL_LIMIT",
    "TOKEN_LIMIT",
    "OUTPUT_REJECTED",
    "EVIDENCE_UNAVAILABLE",
    "EVIDENCE_MISMATCH",
    "COMPARISON_TOO_LARGE",
    "VERSION_SKEW",
    "PERSIST_FAILED",
    "REQUEST_TIMEOUT",
)
NEVER_RETRIED: Final = frozenset({"EVIDENCE_MISMATCH", "COMPARISON_TOO_LARGE", "VERSION_SKEW"})
SERVICE_UNAVAILABLE_CATEGORIES: Final = frozenset(
    {
        "ATTEMPT_TIMEOUT",
        "THROTTLED",
        "MODEL_ERROR",
        "EVIDENCE_UNAVAILABLE",
        "PERSIST_FAILED",
        "REQUEST_TIMEOUT",
    }
)
FAILED_MESSAGE: Final = (
    "The evaluation assistant did not return a valid report. "
    "The computed comparison is still available."
)


@dataclass(frozen=True)
class AttemptOutcome:
    kind: str  # "OUTPUT_ACCEPTED" or a failure category


@dataclass(frozen=True)
class Retry:
    next_attempt: int


@dataclass(frozen=True)
class Persist:
    pass


@dataclass(frozen=True)
class Fail:
    category: str


def next_step(history: Sequence[AttemptOutcome]) -> Retry | Persist | Fail:
    if not history:
        return Retry(1)
    last = history[-1].kind
    if last == "OUTPUT_ACCEPTED":
        return Persist()
    if last not in FAILURE_CATEGORIES:
        raise ValueError("unknown attempt outcome")
    if last in NEVER_RETRIED or len(history) >= MAX_ATTEMPTS:
        return Fail(last)
    return Retry(len(history) + 1)


def failure_code(category: str) -> str:
    # INTERNAL_ERROR stands in for AI_OUTPUT_INVALID, which the contracts do not define (A-06).
    return "SERVICE_UNAVAILABLE" if category in SERVICE_UNAVAILABLE_CATEGORIES else "INTERNAL_ERROR"


def failure_envelope(category: str, correlation_id: str) -> ErrorEnvelope:
    """The 9.4 envelope. The message is the fixed en-US text in every locale (EA-21)."""
    if category not in FAILURE_CATEGORIES:
        raise ValueError("unknown failure category")
    return to_error_envelope(
        ContractIssues(code=failure_code(category), field_errors=()),
        correlation_id,
        message=FAILED_MESSAGE,
    )
