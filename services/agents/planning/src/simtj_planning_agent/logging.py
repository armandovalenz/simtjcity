"""Closed-field structured logger (Requirement 7; design "Structured logger").

One JSON object per line. Only ``ALLOWED_LOG_FIELDS`` are accepted and values are limited to
contract-pattern IDs, enum members, integers and string-keyed maps of integers, so free text
(a note, prompt, model output, token or email) cannot be logged (7.2).

Under tests (``set_strict(True)``) an unknown field or disallowed value raises
``UnknownLogField``; in production the field is dropped.
"""

import json
import logging as _logging
import re
import sys
from collections.abc import Mapping
from typing import Any, Final

from simtj_planning_agent.contract_refs import ID_PATTERNS

ALLOWED_LOG_FIELDS: Final = frozenset(
    {
        "event",
        "requestId",
        "correlationId",
        "projectId",
        "sourceScenarioVersionId",
        "goal",
        "locale",
        "callerRole",
        "status",
        "failureCategory",
        "outcome",
        "operation",
        "errorCode",
        "attempts",
        "attempt",
        "modelId",
        "promptVersion",
        "toolSetVersion",
        "inputTokens",
        "outputTokens",
        "toolCallCounts",
        "agentLatencyMs",
        "totalLatencyMs",
        "candidateCountKept",
        "candidateCountRejected",
        "rejectionReasons",
        "routeKey",
        "httpStatus",
        "durationMs",
        "offendingTokenCount",
    }
)

type LogValue = str | int | Mapping[str, int]

_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
_ENUM_TOKEN = re.compile(r"[A-Za-z0-9._:-]{1,64}")
_VERSION_ID = re.compile(r"v[0-9]{6}")
_ROUTE_KEY = re.compile(r"(GET|POST) /[A-Za-z0-9/{}_-]{1,128}")
_ID_FIELD_PATTERNS: Final = {
    "requestId": re.compile(ID_PATTERNS["req"]),
    "projectId": re.compile(ID_PATTERNS["prj"]),
    "correlationId": _UUID,
    "sourceScenarioVersionId": _VERSION_ID,
}
# Enum-like string fields: a short token, never a sentence (no spaces, no '@').
_TOKEN_FIELDS: Final = frozenset(
    {
        "event",
        "goal",
        "locale",
        "callerRole",
        "status",
        "failureCategory",
        "outcome",
        "operation",
        "errorCode",
        "modelId",
        "promptVersion",
        "toolSetVersion",
    }
)
_INT_MAP_FIELDS: Final = frozenset({"toolCallCounts", "rejectionReasons"})


class UnknownLogField(ValueError):
    """Raised under tests for an unknown field or a value the logger refuses."""


_STATE = {"strict": False}
_LOGGER = _logging.getLogger("simtj.planning")


def set_strict(value: bool) -> None:
    """Strict mode raises on a bad field; otherwise the field is dropped."""
    _STATE["strict"] = value


def _int_ok(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _value_ok(name: str, value: object) -> bool:
    if name in _ID_FIELD_PATTERNS:
        return isinstance(value, str) and _ID_FIELD_PATTERNS[name].fullmatch(value) is not None
    if name == "routeKey":
        return isinstance(value, str) and _ROUTE_KEY.fullmatch(value) is not None
    if name in _TOKEN_FIELDS:
        return isinstance(value, str) and _ENUM_TOKEN.fullmatch(value) is not None
    if name in _INT_MAP_FIELDS:
        return isinstance(value, Mapping) and all(
            isinstance(k, str) and _ENUM_TOKEN.fullmatch(k) is not None and _int_ok(v)
            for k, v in value.items()
        )
    return _int_ok(value)


def sanitize_fields(fields: Mapping[str, Any]) -> dict[str, Any]:
    """Return the loggable subset of ``fields`` (raises under strict mode)."""
    clean: dict[str, Any] = {}
    for name, value in fields.items():
        if name not in ALLOWED_LOG_FIELDS:
            if _STATE["strict"]:
                raise UnknownLogField(f"unknown log field: {name}")
            continue
        if not _value_ok(name, value):
            if _STATE["strict"]:
                raise UnknownLogField(f"disallowed value for log field: {name}")
            continue
        clean[name] = dict(value) if isinstance(value, Mapping) else value
    return clean


def log_event(event: str, **fields: LogValue) -> None:
    """Write one sanitized JSON line for ``event``."""
    clean = sanitize_fields({"event": event, **fields})
    _LOGGER.info(json.dumps(clean, sort_keys=True, separators=(",", ":"), ensure_ascii=True))


def configure_third_party_loggers() -> None:
    """``botocore`` and ``httpx`` log at WARNING or above, ``strands`` at ERROR (PA-14).

    ``strands`` 1.64.0 logs a model-chosen tool name at WARNING ("tool not found in
    registry"), which is model output (7.2); its ERROR lines carry only exception types.
    """
    for name in ("botocore", "httpx"):
        _logging.getLogger(name).setLevel(_logging.WARNING)
    _logging.getLogger("strands").setLevel(_logging.ERROR)


def configure_stdout_logger() -> None:
    """Attach a bare stdout handler to the ``simtj.planning`` logger (Lambda, runtime)."""
    if not _LOGGER.handlers:
        handler = _logging.StreamHandler(sys.stdout)
        handler.setFormatter(_logging.Formatter("%(message)s"))
        _LOGGER.addHandler(handler)
    _LOGGER.setLevel(_logging.INFO)
    _LOGGER.propagate = False
