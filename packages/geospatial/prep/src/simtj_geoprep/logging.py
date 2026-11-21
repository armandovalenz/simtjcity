"""Sanitized JSON logger with the closed field set of the TypeScript logger (Requirement 18).

One JSON line per call on stdout. Any key outside ``LOG_FIELDS`` raises ``ValueError``, and so
does any value that is not a scalar of the expected type, so a request body, token or object
can never reach the log.
"""

from __future__ import annotations

import json
import sys
from collections.abc import Mapping
from typing import Any, TextIO

LOG_FIELDS: frozenset[str] = frozenset(
    {
        "level",
        "message",
        "correlationId",
        "projectId",
        "areaId",
        "networkRevisionId",
        "step",
        "durationMs",
        "outcome",
        "errorCode",
        "count",
        "reason",  # failing gate code
        "ids",  # up to 20 comma-joined SUMO IDs (not PII)
        "metrics",  # compact key=value quality numbers
    }
)
LOG_LEVELS: frozenset[str] = frozenset({"debug", "info", "warn", "error"})
_INT_FIELDS = frozenset({"durationMs", "count"})


def _check(fields: Mapping[str, Any]) -> None:
    unknown = sorted(set(fields) - LOG_FIELDS)
    if unknown:
        raise ValueError(f"log field not allowed: {', '.join(unknown)}")
    for required in ("level", "message"):
        if required not in fields:
            raise ValueError(f"log field required: {required}")
    if fields["level"] not in LOG_LEVELS:
        raise ValueError("log field level must be one of debug, info, warn, error")
    for key, value in fields.items():
        if key in _INT_FIELDS:
            if isinstance(value, bool) or not isinstance(value, int):
                raise ValueError(f"log field {key} must be an int")
        elif not isinstance(value, str):
            raise ValueError(f"log field {key} must be a string")


def log(stream: TextIO | None = None, /, **fields: Any) -> None:
    """Write one sanitized JSON log line; reject any key outside the closed field set."""
    _check(fields)
    out = stream if stream is not None else sys.stdout
    out.write(json.dumps(fields, separators=(",", ":"), sort_keys=True) + "\n")
    out.flush()
