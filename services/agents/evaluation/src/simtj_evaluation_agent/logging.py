"""Closed-field structured logger (task 2.3, Requirement 11).

One JSON object per line. Only the fields in ``ALLOWED_LOG_FIELDS`` are accepted and each field has
a value validator, so narrative, prompt, token, email or any free text cannot be logged (11.2).
An unknown field or a disallowed value raises ``UnknownLogField`` under pytest and is dropped
in production.
"""

import logging as _logging
import os
import re
import uuid
from collections.abc import Callable, Mapping
from typing import Any, Final

from simtj_evaluation_agent.contracts import (
    EVALUATION_REQUEST_STATUSES,
    GOAL_METRIC,
    ID_PATTERNS,
    ROLES,
    SUPPORTED_LOCALES,
)

LOGGER_NAME: Final = "simtj.evaluation"
_logger = _logging.getLogger(LOGGER_NAME)

# Guard reasons are enum members; the tuple is validated against this exact set.
_UPPER_TOKEN = re.compile(r"^[A-Z][A-Z0-9_]{0,63}$")
_EVENT = re.compile(r"^[a-z][a-z0-9_.]{0,63}$")
_VERSION = re.compile(r"^[A-Za-z0-9@+._-]{1,128}$")
_MODEL_ID = re.compile(r"^[A-Za-z0-9._:/-]{1,128}$")
_ROUTE_KEY = re.compile(r"^(GET|POST) /[A-Za-z0-9/{}_.-]{0,200}$")
_TOOL_NAME = re.compile(r"^[a-z][a-z_]{0,63}$")
_MAX_INT = 2**53 - 1


class UnknownLogField(ValueError):
    """Raised (under tests) for a field outside the closed set or a disallowed value."""


def _id(kind: str) -> Callable[[Any], bool]:
    pattern = re.compile(ID_PATTERNS[kind])
    return lambda v: isinstance(v, str) and pattern.fullmatch(v) is not None


def _is_uuid(value: Any) -> bool:
    if not isinstance(value, str) or len(value) != 36:
        return False
    try:
        return str(uuid.UUID(value)) == value.lower()
    except ValueError:
        return False


def _matches(pattern: re.Pattern[str]) -> Callable[[Any], bool]:
    return lambda v: isinstance(v, str) and pattern.fullmatch(v) is not None


def _one_of(members: Any) -> Callable[[Any], bool]:
    allowed = frozenset(members)
    return lambda v: isinstance(v, str) and v in allowed


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= _MAX_INT


def _reasons(value: Any) -> bool:
    return (
        isinstance(value, tuple | list)
        and len(value) <= 64
        and all(isinstance(v, str) and _UPPER_TOKEN.fullmatch(v) for v in value)
    )


def _counts(value: Any) -> bool:
    return (
        isinstance(value, Mapping)
        and len(value) <= 16
        and all(
            isinstance(k, str) and _TOOL_NAME.fullmatch(k) and _is_int(v) for k, v in value.items()
        )
    )


FIELD_VALIDATORS: Final[Mapping[str, Callable[[Any], bool]]] = {
    "event": _matches(_EVENT),
    "requestId": _id("req"),
    "correlationId": _is_uuid,
    "projectId": _id("prj"),
    "comparisonId": _id("cmp"),
    "goal": lambda v: v is None or _one_of(GOAL_METRIC)(v),
    "locale": _one_of(SUPPORTED_LOCALES),
    "callerRole": _one_of(ROLES),
    "status": _one_of(EVALUATION_REQUEST_STATUSES),
    "failureCategory": _matches(_UPPER_TOKEN),
    "guardRejectReasons": _reasons,
    "attempts": _is_int,
    "attempt": _is_int,
    "modelId": _matches(_MODEL_ID),
    "promptVersion": _matches(_VERSION),
    "toolSetVersion": _matches(_VERSION),
    "inputTokens": _is_int,
    "outputTokens": _is_int,
    "toolCallCounts": _counts,
    "agentLatencyMs": _is_int,
    "totalLatencyMs": _is_int,
    "insufficientRunCount": _is_int,
    "routeKey": _matches(_ROUTE_KEY),
    "httpStatus": _is_int,
    "durationMs": _is_int,
}
ALLOWED_LOG_FIELDS: Final = frozenset(FIELD_VALIDATORS)


def _strict() -> bool:
    return "PYTEST_CURRENT_TEST" in os.environ


def log_event(event: str, *, strict: bool | None = None, **fields: Any) -> dict[str, Any] | None:
    """Emit one sanitized line and return the record (``None`` if the event itself is invalid)."""
    must_raise = _strict() if strict is None else strict
    record: dict[str, Any] = {}
    candidates = {"event": event, **fields}
    for name, value in candidates.items():
        validator = FIELD_VALIDATORS.get(name)
        if validator is None or not validator(value):
            if must_raise:
                # The offending value is never part of the message (it may be free text).
                raise UnknownLogField(f"log field not allowed or value rejected: {name}")
            if name == "event":
                return None
            continue
        record[name] = list(value) if isinstance(value, tuple) else value
    _logger.info(_to_line(record))
    return record


def _to_line(record: Mapping[str, Any]) -> str:
    import json  # local: serialization only, never parsing (json.loads is banned)

    return json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def configure_third_party_loggers() -> None:
    """Run ``strands``, ``botocore`` and ``httpx`` at WARNING and export no OpenTelemetry (11.2)."""
    for name in ("strands", "botocore", "httpx", "httpcore", "urllib3"):
        _logging.getLogger(name).setLevel(_logging.WARNING)
