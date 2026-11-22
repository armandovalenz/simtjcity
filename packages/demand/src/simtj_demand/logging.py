"""Structured JSON logging (design "Logging").

One JSON object per line on stdout. Messages come from a fixed catalogue and fields from a
closed set, so no token, prompt or tool output can leak into a log line. An unknown field raises
``ValueError`` under pytest and is dropped in production (requirement 10.4). The
``correlationId`` is bound once and added to every line (requirement 10.2).
"""

from __future__ import annotations

import json
import os
import sys
from typing import Any, Final, TextIO

MESSAGES: Final[frozenset[str]] = frozenset(
    {
        "demand.build.started",
        "demand.build.completed",
        "demand.build.failed",
        "demand.tool.finished",
        "demand.cleanup.failed",
        "demand.default.status_not_recorded",
    }
)

ALLOWED_FIELDS: Final[frozenset[str]] = frozenset(
    {
        "correlationId",
        "projectId",
        "networkRevisionId",
        "zoneSetRevisionId",
        "demandRevisionId",
        "seed",
        "step",
        "tool",
        "durationMs",
        "tripCount",
        "requestedTrips",
        "unroutableTrips",
        "errorCode",
        "outcome",
        "key",
    }
)

LEVELS: Final[frozenset[str]] = frozenset({"DEBUG", "INFO", "WARNING", "ERROR"})


def _strict() -> bool:
    return "PYTEST_CURRENT_TEST" in os.environ


class JsonLogger:
    """Logger bound to one ``correlationId``."""

    def __init__(self, correlation_id: str, stream: TextIO | None = None) -> None:
        self._correlation_id = correlation_id
        self._stream = stream

    def log(self, level: str, message: str, **fields: Any) -> None:
        if level not in LEVELS:
            raise ValueError(f"unknown log level: {level}")
        if message not in MESSAGES:
            raise ValueError(f"message not in catalogue: {message}")
        unknown = sorted(set(fields) - ALLOWED_FIELDS)
        if unknown and _strict():
            raise ValueError(f"unknown log field(s): {', '.join(unknown)}")
        line: dict[str, Any] = {
            k: v for k, v in fields.items() if k in ALLOWED_FIELDS and k != "correlationId"
        }
        line["level"] = level
        line["message"] = message
        line["correlationId"] = self._correlation_id
        stream = self._stream if self._stream is not None else sys.stdout
        stream.write(json.dumps(line, sort_keys=True, separators=(",", ":")) + "\n")
        stream.flush()


_bound: JsonLogger | None = None


def bind_correlation_id(correlation_id: str) -> JsonLogger:
    """Bind the ``correlationId`` once for the module-level ``log`` function."""
    global _bound  # noqa: PLW0603
    _bound = JsonLogger(correlation_id)
    return _bound


def log(level: str, message: str, **fields: Any) -> None:
    """Write one log line through the bound logger."""
    if _bound is None:
        raise RuntimeError("correlationId is not bound; call bind_correlation_id first")
    _bound.log(level, message, **fields)
