"""Closed-field JSON logger for the runner (requirement 15.5, design "Error and log hygiene").

One JSON object per line. Messages come from a fixed catalogue and fields from the closed set
shared with the TypeScript logger (``services/simulation/src/log.ts``). Every value is checked
against a per-field shape, so a JWT, URL, e-mail address or request body cannot be logged even
under an allowed key. An unknown key raises ``ValueError`` when ``strict`` (the default under
pytest) and is dropped otherwise.
"""

from __future__ import annotations

import json
import os
import re
import sys
from collections.abc import Callable
from typing import Any, Final, TextIO

MESSAGES: Final[frozenset[str]] = frozenset(
    {
        "runner.started",
        "runner.step.finished",
        "runner.transition",
        "runner.transition.rejected",
        "runner.publish.failed",
        "runner.upload.finished",
        "runner.failed",
        "runner.completed",
        "runner.cancelled",
        "runner.sequence.exhausted",
        "runner.tool.stderr",
        "runner.telemetry.sample",
        "runner.telemetry.truncated",
    }
)

ALLOWED_FIELDS: Final[frozenset[str]] = frozenset(
    {
        "requestId",
        "projectId",
        "scenarioVersionId",
        "runId",
        "correlationId",
        "status",
        "fromStatus",
        "toStatus",
        "durationMs",
        "count",
        "failureCategory",
        "outcome",
        "routeKey",
        "role",
        "permission",
        "httpStatus",
        "step",
        "vehicleCount",
        "publishedVehicleCount",
        "partCount",
        "bytes",
    }
)

LEVELS: Final[frozenset[str]] = frozenset({"DEBUG", "INFO", "WARNING", "ERROR"})

_RUN_STATUSES: Final[frozenset[str]] = frozenset(
    {
        "CREATED",
        "VALIDATING",
        "QUEUED",
        "PREPARING",
        "RUNNING",
        "FINALIZING",
        "SUCCEEDED",
        "FAILED",
        "CANCELLED",
    }
)
_FAILURE_CATEGORIES: Final[frozenset[str]] = frozenset(
    {
        "VALIDATION_FAILED",
        "INPUT_MISSING",
        "SUMO_ERROR",
        "TIMEOUT",
        "MANIFEST_INVALID",
        "INFRASTRUCTURE_ERROR",
        "CANCELLED",
    }
)

_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,47}")
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
_REQUEST_ID = re.compile(r"[A-Za-z0-9=-]{1,64}")
_TOKEN = re.compile(r"[A-Z][A-Z0-9_]{0,63}")
_STEP = re.compile(r"[a-z][a-z0-9_]{0,63}")
_ROUTE_KEY = re.compile(r"(GET|POST|PUT|DELETE) /[A-Za-z0-9/{}_-]{0,96}")
_ROLE = re.compile(r"simtj-[a-z]{1,32}")
_PERMISSION = re.compile(r"[a-z]{1,16}\.[A-Za-z]{1,32}")
_MAX_COUNT: Final[int] = 10_000_000_000


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _prefixed(prefix: str) -> Callable[[Any], bool]:
    return lambda v: (
        isinstance(v, str) and v.startswith(prefix) and bool(_ID.fullmatch(v[len(prefix) :]))
    )


_VALIDATORS: Final[dict[str, Callable[[Any], bool]]] = {
    "requestId": lambda v: isinstance(v, str) and _REQUEST_ID.fullmatch(v) is not None,
    "projectId": _prefixed("prj-"),
    "scenarioVersionId": lambda v: isinstance(v, str) and re.fullmatch(r"v[0-9]{6}", v) is not None,
    "runId": _prefixed("run-"),
    "correlationId": lambda v: isinstance(v, str) and _UUID.fullmatch(v) is not None,
    "status": lambda v: v in _RUN_STATUSES,
    "fromStatus": lambda v: v in _RUN_STATUSES,
    "toStatus": lambda v: v in _RUN_STATUSES,
    "durationMs": lambda v: _is_int(v) and 0 <= v <= _MAX_COUNT,
    "count": lambda v: _is_int(v) and 0 <= v <= _MAX_COUNT,
    "failureCategory": lambda v: v in _FAILURE_CATEGORIES,
    "outcome": lambda v: isinstance(v, str) and _TOKEN.fullmatch(v) is not None,
    "routeKey": lambda v: isinstance(v, str) and _ROUTE_KEY.fullmatch(v) is not None,
    "role": lambda v: isinstance(v, str) and _ROLE.fullmatch(v) is not None,
    "permission": lambda v: isinstance(v, str) and _PERMISSION.fullmatch(v) is not None,
    "httpStatus": lambda v: _is_int(v) and 100 <= v <= 599,
    "vehicleCount": lambda v: _is_int(v) and 0 <= v <= _MAX_COUNT,
    "publishedVehicleCount": lambda v: _is_int(v) and 0 <= v <= _MAX_COUNT,
    "partCount": lambda v: _is_int(v) and 0 <= v <= _MAX_COUNT,
    "bytes": lambda v: _is_int(v) and 0 <= v <= _MAX_COUNT,
    "step": lambda v: isinstance(v, str) and _STEP.fullmatch(v) is not None,
}


def _default_strict() -> bool:
    return "PYTEST_CURRENT_TEST" in os.environ


class JsonLogger:
    """Logger bound to nothing: callers pass ``correlationId`` and ``runId`` per line."""

    def __init__(self, stream: TextIO | None = None, *, strict: bool | None = None) -> None:
        self._stream = stream
        self._strict = _default_strict() if strict is None else strict

    def log(self, level: str, message: str, **fields: Any) -> None:
        if level not in LEVELS:
            raise ValueError("unknown log level")
        if message not in MESSAGES:
            raise ValueError("message not in catalogue")
        unknown = sorted(set(fields) - ALLOWED_FIELDS)
        if unknown and self._strict:
            raise ValueError(f"unknown log field(s): {', '.join(unknown)}")
        line: dict[str, Any] = {}
        for key, value in fields.items():
            if key in ALLOWED_FIELDS and _VALIDATORS[key](value):
                line[key] = value
            elif key in ALLOWED_FIELDS and self._strict:
                raise ValueError(f"log field has an unacceptable value: {key}")
        line["level"] = level
        line["message"] = message
        stream = self._stream if self._stream is not None else sys.stdout
        stream.write(json.dumps(line, sort_keys=True, separators=(",", ":")) + "\n")
        stream.flush()


_PATH_RE = re.compile(r"(?:[A-Za-z]:)?(?:[\\/][^\s\\/:'\"]+)+")
STDERR_TAIL_LINES: Final[int] = 20


def tool_stderr_tail(text: str) -> str:
    """The last 20 lines of tool stderr with every path reduced to its base name.

    For the task log only: the result never goes into a message, event or Run item.
    """
    lines = text.splitlines()[-STDERR_TAIL_LINES:]

    def base_name(match: re.Match[str]) -> str:
        return re.split(r"[\\/]", match.group(0).rstrip("\\/"))[-1]

    return "\n".join(_PATH_RE.sub(base_name, line) for line in lines)
