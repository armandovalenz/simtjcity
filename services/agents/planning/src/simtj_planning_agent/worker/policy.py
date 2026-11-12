"""Retry policy and failure envelopes (Requirements 6.2, 6.3, 6.4, 8.3, 14.7).

Pure: ``next_step`` maps the history of attempt outcomes to the worker's next move, and
``failure_envelope`` builds the localized, machine-readable ``FAILED`` body. No retry ever
repairs output or changes inputs: attempt 2 receives the same payload as attempt 1 (6.3).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final, Literal

from simtj_contracts import ContractIssues, ErrorEnvelope, to_error_envelope

from simtj_planning_agent.limits import MAX_ATTEMPTS

# Failure categories of the design "Error Handling". PROVISIONAL: the contract constant
# PLANNING_FAILURE_CATEGORIES (gap A-06) does not exist yet; replace this tuple with it.
FAILURE_CATEGORIES: Final = (
    "ATTEMPT_TIMEOUT",
    "THROTTLED",
    "MODEL_ERROR",
    "TOOL_LIMIT",
    "TOKEN_LIMIT",
    "OUTPUT_REJECTED",
    "INDEX_UNAVAILABLE",
    "PERSIST_FAILED",
    "REQUEST_TIMEOUT",
    "STRANDED_ARTIFACT",
)
type FailureCategory = Literal[
    "ATTEMPT_TIMEOUT",
    "THROTTLED",
    "MODEL_ERROR",
    "TOOL_LIMIT",
    "TOKEN_LIMIT",
    "OUTPUT_REJECTED",
    "INDEX_UNAVAILABLE",
    "PERSIST_FAILED",
    "REQUEST_TIMEOUT",
    "STRANDED_ARTIFACT",
]

# A request-ending category -> the contract error code (PA-12: ``AI_OUTPUT_INVALID`` is not in
# ERROR_CODES, so rejected output and limits end as ``INTERNAL_ERROR``).
CATEGORY_CODE: Final = {
    "ATTEMPT_TIMEOUT": "SERVICE_UNAVAILABLE",
    "THROTTLED": "SERVICE_UNAVAILABLE",
    "MODEL_ERROR": "SERVICE_UNAVAILABLE",
    "INDEX_UNAVAILABLE": "SERVICE_UNAVAILABLE",
    "PERSIST_FAILED": "SERVICE_UNAVAILABLE",
    "REQUEST_TIMEOUT": "SERVICE_UNAVAILABLE",
    "OUTPUT_REJECTED": "INTERNAL_ERROR",
    "TOOL_LIMIT": "INTERNAL_ERROR",
    "TOKEN_LIMIT": "INTERNAL_ERROR",
}
# Categories that are never retried (the failure is not the model's).
_NO_RETRY: Final = frozenset({"INDEX_UNAVAILABLE", "PERSIST_FAILED"})

FAILURE_MESSAGE: Final = {
    "en-US": "The planning assistant did not return a valid proposal. Try again or edit manually.",
    "es-MX": (
        "El asistente de planeación no devolvió una propuesta válida. "
        "Intenta de nuevo o edita manualmente."
    ),
}


@dataclass(frozen=True, slots=True)
class AttemptOutcome:
    """What one agent attempt produced.

    ``category`` is a model/runtime failure category, or ``"OUTPUT"`` when the agent answered.
    ``kept`` is the number of candidates the Output_Guard kept (only for ``OUTPUT``); zero kept
    makes the attempt a rejected output.
    """

    category: Literal[
        "ATTEMPT_TIMEOUT",
        "THROTTLED",
        "MODEL_ERROR",
        "TOOL_LIMIT",
        "TOKEN_LIMIT",
        "INDEX_UNAVAILABLE",
        "OUTPUT",
    ]
    kept: int = 0


@dataclass(frozen=True, slots=True)
class Retry:
    """Run another attempt with the same inputs."""


@dataclass(frozen=True, slots=True)
class Persist:
    """Store the proposal of the last attempt."""


@dataclass(frozen=True, slots=True)
class Fail:
    category: FailureCategory

    @property
    def code(self) -> str:
        return CATEGORY_CODE[self.category]


type Step = Retry | Persist | Fail


def outcome_category(outcome: AttemptOutcome) -> FailureCategory | None:
    """The failure category of an outcome; ``None`` for output with a kept candidate."""
    if outcome.category == "OUTPUT":
        return None if outcome.kept >= 1 else "OUTPUT_REJECTED"
    return outcome.category


def next_step(history: Sequence[AttemptOutcome]) -> Step:
    """At most ``MAX_ATTEMPTS`` attempts; persist on the first output with a kept candidate.

    Otherwise retry until the attempts run out (never after ``INDEX_UNAVAILABLE``), then fail
    with the category of the last failure.
    """
    if not history:
        return Retry()
    last = history[-1]
    category = outcome_category(last)
    if category is None:
        return Persist()
    if category in _NO_RETRY or len(history) >= MAX_ATTEMPTS:
        return Fail(category)
    return Retry()


def failure_envelope(category: str, locale: str, correlation_id: str) -> ErrorEnvelope:
    """The ``FAILED`` body: mapped code, ``retryable`` from the code table, localized message.

    ``STRANDED_ARTIFACT`` is a log category only and never ends a request with an envelope.
    """
    if category not in CATEGORY_CODE:
        raise ValueError("category does not end a request with a failure envelope")
    return to_error_envelope(
        ContractIssues(code=CATEGORY_CODE[category], field_errors=()),
        correlation_id,
        FAILURE_MESSAGE[locale],
    )
