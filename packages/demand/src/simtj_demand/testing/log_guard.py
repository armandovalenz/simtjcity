"""Suite-wide log sanitization check (task 15.1, requirements 5.5 and 10.4).

``find_log_violations`` is pure and unit-tested; the autouse fixture in the package
``conftest.py`` feeds it every logger call and, at teardown, the captured stdout and stderr.

OD values are single numbers (for example ``60``) and cannot be searched for as text without
false positives, so the check looks for the OD *structure* of the request fixtures: the
``odMatrix`` and ``vehiclesPerHour`` keys and the zone-pair keys a request carries.
"""

from __future__ import annotations

import json
from typing import Any, Final

from simtj_demand.logging import ALLOWED_FIELDS, MESSAGES

FORBIDDEN_MARKERS: Final[tuple[str, ...]] = (
    "X-Amz-Signature",
    "Eclipse SUMO",
    "odMatrix",
    "vehiclesPerHour",
    "originZoneId",
    "destinationZoneId",
)
_ENVELOPE: Final[frozenset[str]] = frozenset({"level", "message"})


def find_log_violations(text: str) -> list[str]:
    """Return one description per violation found in ``text`` (empty list when clean)."""
    found = [f"forbidden marker {m!r}" for m in FORBIDDEN_MARKERS if m in text]
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped.startswith("{"):
            continue
        try:
            row = json.loads(stripped)
        except ValueError:
            continue
        if not isinstance(row, dict) or row.get("message") not in MESSAGES:
            continue
        extra = sorted(set(row) - ALLOWED_FIELDS - _ENVELOPE)
        if extra:
            found.append(f"field(s) outside the closed set: {', '.join(extra)}")
    return found


def record_line(sink: list[str], message: str, level: str, fields: dict[str, Any]) -> None:
    """Record what ``JsonLogger.log`` accepted, whatever stream it was bound to."""
    kept = {k: v for k, v in fields.items() if k in ALLOWED_FIELDS}
    sink.append(json.dumps({"level": level, "message": message, **kept}, default=str) + "\n")
