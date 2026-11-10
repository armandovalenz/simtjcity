"""Sanitized log builders (Requirement 12.3), twin of ``services/realtime/src/log.ts``.

Same closed field list, same redaction rules. Strings are truncated to 256 characters (code
points here, UTF-16 units in TypeScript; identical for the ASCII values logged in practice).
"""

import json
import re
from collections.abc import Mapping
from typing import Any

PUBLISH_LOG_FIELDS: tuple[str, ...] = (
    "event",
    "runId",
    "eventId",
    "type",
    "sequence",
    "correlationId",
    "code",
    "durationMs",
    "attempts",
)
MAX_LOG_STRING = 256
REDACTED = "[REDACTED]"

_JWT = re.compile(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
_EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE)
_UUID_FIELDS = frozenset({"correlationId", "connectionId"})

type LogValue = str | int | float | bool | None


def sanitize_log_value(value: Any, field: str | None = None) -> LogValue:
    """Numbers and booleans are kept; a string is redacted when it looks like a secret."""
    if isinstance(value, bool):
        return value
    if isinstance(value, int | float):
        return value if value == value and value not in (float("inf"), float("-inf")) else None
    if not isinstance(value, str):
        return None
    if _JWT.fullmatch(value) or _EMAIL.search(value):
        return REDACTED
    if _UUID.fullmatch(value) and field not in _UUID_FIELDS:
        return REDACTED
    return value[:MAX_LOG_STRING]


def build_publish_failure_log_line(fields: Mapping[str, Any], secrets: tuple[str, ...] = ()) -> str:
    """One JSON line with only the declared fields, in declared order."""
    live = [s for s in secrets if s]
    out: dict[str, LogValue] = {}
    for key in PUBLISH_LOG_FIELDS:
        if key not in fields or fields[key] is None:
            continue
        raw = fields[key]
        clean = sanitize_log_value(raw, key)
        if isinstance(raw, str) and any(s in raw for s in live):
            clean = REDACTED
        out[key] = clean
    return json.dumps(out, separators=(",", ":"), ensure_ascii=False)
