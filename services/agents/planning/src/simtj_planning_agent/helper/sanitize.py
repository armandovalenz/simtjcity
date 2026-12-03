"""Sanitizer for everything the AI Helper writes to AgentCore Memory (pure).

Redacts emails, JWTs, bearer tokens, AWS keys, ``key=value`` secrets, phone-like and
card-like digit runs, Mexican CURP/RFC identifiers and long opaque tokens, and removes
retrieved-memory blocks so a recalled record is never written back as a new one.
"""

import re
from collections.abc import Mapping
from typing import Any, Final

REDACTED: Final = "[REDACTED]"

_PATTERNS: Final = tuple(
    re.compile(p, re.IGNORECASE)
    for p in (
        r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}",  # email
        r"eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?",  # JWT
        r"\bbearer\s+[A-Za-z0-9._~+/=-]{8,}",  # bearer token
        r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b",  # AWS access key id
        r"\b(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|authorization)\b"
        r"\s*[:=]\s*\S+",  # key=value secret
        r"\b[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d\b",  # CURP
        r"\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b",  # RFC
        r"(?<![\w-])\+?\d(?:[\s().-]?\d){9,18}(?![\w-])",  # phone / card like digit runs
        r"(?<![\w-])[A-Za-z0-9_+/=-]{32,}(?![\w-])",  # long opaque token
    )
)
_RETRIEVED_BLOCK: Final = re.compile(
    r"<(user_context|simtj-memory)\b[^>]*>.*?</\1[^>]*>", re.DOTALL | re.IGNORECASE
)


def sanitize_text(text: str) -> str:
    """Return ``text`` without retrieved-memory blocks and with sensitive spans redacted."""
    clean = _RETRIEVED_BLOCK.sub("", text)
    for pattern in _PATTERNS:
        clean = pattern.sub(REDACTED, clean)
    return clean


_ID_TOKEN: Final = re.compile(r"\b(?:rec|req|scn|run|cmp|prj|net)-[a-z0-9][a-z0-9-]{0,47}\b")


def sanitize_pointer_text(text: str) -> str:
    """``sanitize_text`` for a recommendation pointer: SimTJ ids in it stay readable.

    A ``req-`` id is 44 characters and would be redacted as a long opaque token, which would
    break the pointer. Only text of the exact id shapes is kept; everything around it is
    sanitized as usual (emails, tokens, secrets, retrieved-memory blocks).
    """
    out: list[str] = []
    last = 0
    for match in _ID_TOKEN.finditer(text):
        out.append(sanitize_text(text[last : match.start()]))
        out.append(match.group(0))
        last = match.end()
    out.append(sanitize_text(text[last:]))
    return "".join(out)


def sanitize_value(value: Any) -> Any:
    """Sanitize every string inside a JSON-like structure (dict keys are schema names)."""
    if isinstance(value, str):
        return sanitize_text(value)
    if isinstance(value, Mapping):
        return {key: sanitize_value(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [sanitize_value(item) for item in value]
    return value


def sanitize_message(message: Mapping[str, Any]) -> dict[str, Any]:
    """A sanitized copy of a Strands message (text, tool input and tool result strings)."""
    return dict(sanitize_value(message))
