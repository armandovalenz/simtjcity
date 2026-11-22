"""Required candidate content (Requirements 3.4, 3.5, 3.6).

Functions take a candidate as a wire-name mapping (``camelCase`` keys), the shape the
Output_Guard works on before the final contract parse.
"""

from collections.abc import Mapping
from typing import Any, Final

from simtj_contracts import GOAL_METRIC

# The Synthetic_Demand_Assumption per Planning_Locale (glossary of the requirements).
SYNTHETIC_ASSUMPTION_TEXT: Final = {
    "en-US": "Demand is synthetic, not observed.",
    "es-MX": "La demanda es sintética, no observada.",
}


def synthetic_assumption(locale: str, demand_revision_id: str) -> str:
    """``"<locale text> (<demandRevisionId>)"``: the one entry every candidate must carry."""
    return f"{SYNTHETIC_ASSUMPTION_TEXT[locale]} ({demand_revision_id})"


def missing_fields(candidate: Mapping[str, Any]) -> tuple[str, ...]:
    """Required content that is absent or empty (3.4).

    ``rationale`` must be non-blank, ``assumptions`` non-empty, and ``risks`` (a list, which
    may be empty) and ``expectedDirection`` must be present. The contract keeps the last two
    optional for now, so the guard enforces them.
    """
    missing: list[str] = []
    rationale = candidate.get("rationale")
    if not isinstance(rationale, str) or not rationale.strip():
        missing.append("rationale")
    assumptions = candidate.get("assumptions")
    if not isinstance(assumptions, list) or not assumptions:
        missing.append("assumptions")
    if not isinstance(candidate.get("risks"), list):
        missing.append("risks")
    if not isinstance(candidate.get("expectedDirection"), Mapping):
        missing.append("expectedDirection")
    return tuple(missing)


def has_synthetic_assumption(
    candidate: Mapping[str, Any], locale: str, demand_revision_id: str
) -> bool:
    """An ``assumptions`` entry equal to the exact Synthetic_Demand_Assumption (3.5)."""
    expected = synthetic_assumption(locale, demand_revision_id)
    return any(a == expected for a in candidate.get("assumptions", []) or [])


def expected_direction_ok(candidate: Mapping[str, Any], goal: str) -> bool:
    """``expectedDirection.metric`` is the D-02 metric of the goal (3.6)."""
    direction = candidate.get("expectedDirection")
    return isinstance(direction, Mapping) and direction.get("metric") == GOAL_METRIC[goal]
