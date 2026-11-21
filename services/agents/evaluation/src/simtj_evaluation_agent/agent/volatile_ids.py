"""Volatile ID normalization and the Recorded_Model request hash (task 14.1, EA-23, 15.8, 15.9).

A recording must replay under a second execution that uses fresh request, report, run,
comparison and correlation IDs and a fresh untrusted-block nonce. ``normalize_volatile_ids``
replaces each such value with ``<kind:n>`` (n by first occurrence per kind) and escapes ``\\`` and
``<`` everywhere else, so a literal ``<runId:1>`` in a message can never collide with a
placeholder. The mapping is injective on everything except Volatile_Id values themselves.
Written for this package from the design; nothing is imported from the planning agent.
"""

import hashlib
import re
from collections.abc import Mapping, Sequence
from typing import Any, Final

from simtj_evaluation_agent.contracts import canonical_json

VOLATILE_ID_KINDS: Final = (
    "runId",
    "comparisonId",
    "reportId",
    "requestId",
    "proposalId",
    "correlationId",
    "nonce",
)
_SLUG: Final = r"[a-z0-9][a-z0-9-]{0,47}"
_PATTERNS: Final[Mapping[str, str]] = {
    "runId": rf"run-{_SLUG}",
    "comparisonId": rf"cmp-{_SLUG}",
    "reportId": rf"rep-{_SLUG}",
    "requestId": rf"req-{_SLUG}",
    "proposalId": rf"prop-{_SLUG}",
    "correlationId": r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
    "nonce": r"[0-9a-f]{32}",
}
# An ID may follow a JSON line-break escape (backslash + n, r or t), whose letter is not part of it.
_BOUNDARY_BEFORE: Final = r"(?:(?<![A-Za-z0-9-])|(?<=\\[nrt]))"
_BOUNDARY_AFTER: Final = r"(?![A-Za-z0-9-])"
_COMBINED: Final = re.compile(
    "|".join(
        f"{_BOUNDARY_BEFORE}(?P<{kind}>{_PATTERNS[kind]}){_BOUNDARY_AFTER}"
        for kind in ("correlationId", "nonce", *(k for k in VOLATILE_ID_KINDS[:5]))
    )
)


def _escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("<", "\\<")


def normalize_volatile_ids(text: str) -> str:
    """Replace each Volatile_Id by ``<kind:n>`` (n by first occurrence per kind) and escape ``\\``
    and ``<`` in everything else, so a literal ``<runId:1>`` cannot look like a placeholder."""
    seen: dict[str, dict[str, int]] = {kind: {} for kind in VOLATILE_ID_KINDS}
    out: list[str] = []
    cursor = 0
    for match in _COMBINED.finditer(text):
        kind = match.lastgroup
        assert kind is not None
        out.append(_escape(text[cursor : match.start()]))
        values = seen[kind]
        number = values.setdefault(match.group(kind), len(values) + 1)
        out.append(f"<{kind}:{number}>")
        cursor = match.end()
    out.append(_escape(text[cursor:]))
    return "".join(out)


def request_hash(
    system_prompt: str | None,
    tool_specs: Sequence[Mapping[str, Any]] | None,
    messages: Sequence[Mapping[str, Any]],
) -> str:
    """``sha256(normalize_volatile_ids(canonical_json({system, tools, messages})))`` (15.8)."""
    document = {
        "system": system_prompt,
        "tools": list(tool_specs or []),
        "messages": list(messages),
    }
    normalized = normalize_volatile_ids(canonical_json(document))
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()
