"""Numeric_Token parser and the numeric rule (Requirements 3.5, 3.7, 14.5).

A Numeric_Token is a maximal run of digits with optional ``,`` grouping and an optional ``.``
decimal part. ``es-MX`` and ``en-US`` share these separators, so one parser serves both
locales. Values compare as ``Decimal``: ``1,200``, ``1200`` and ``1200.0`` are one value.

Deviation from the design regex: lookarounds keep a token from being a slice of a longer digit
run (``1,2345`` is ``1`` and ``2345``, never ``1,234`` and ``5``), which the design states in
words ("a token that is a substring of a longer digit run is not a separate token").
"""

import re
from collections.abc import Iterable, Mapping
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Final

from simtj_planning_agent.guard.assumptions import synthetic_assumption

if TYPE_CHECKING:
    from simtj_planning_agent.tools.ledger import ToolLedger

NUMERIC_TOKEN: Final = (
    r"(?<![0-9])(?:[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)(?![0-9])"
)
_TOKEN_RE: Final = re.compile(NUMERIC_TOKEN)


def numeric_tokens(text: str) -> list[Decimal]:
    """Every Numeric_Token of ``text`` as a ``Decimal``, in order, ``,`` removed."""
    return [Decimal(m.group(0).replace(",", "")) for m in _TOKEN_RE.finditer(text)]


def _id_tokens(values: Iterable[object]) -> set[Decimal]:
    out: set[Decimal] = set()
    for value in values:
        if isinstance(value, str):
            out.update(numeric_tokens(value))
    return out


def allowed_numbers(
    candidate: Mapping[str, Any], ledger: "ToolLedger", demand_revision_id: str
) -> frozenset[Decimal]:
    """Numbers a candidate's text may mention.

    The tokens of every ID in the candidate's operations (``edgeId``, ``junctionId``,
    ``phaseId``, ``routeId``, ``stopIds``), the operation parameters (``durationSeconds``,
    ``headwayMinutes``) and every number the tools returned in this request. The demand
    revision's own digits are handled separately by the exemption in
    ``disallowed_numeric_tokens``.
    """
    allowed: set[Decimal] = set(ledger.allowed_numbers)
    for op in candidate.get("operations", []):
        allowed |= _id_tokens(op.get(key) for key in ("edgeId", "junctionId", "phaseId", "routeId"))
        allowed |= _id_tokens(op.get("stopIds", []))
        for key in ("durationSeconds", "headwayMinutes"):
            value = op.get(key)
            if isinstance(value, int) and not isinstance(value, bool):
                allowed.add(Decimal(value))
    return frozenset(allowed)


def candidate_texts(candidate: Mapping[str, Any]) -> list[str]:
    """The free-text fields of a candidate: rationale, assumptions, risks."""
    texts: list[str] = []
    rationale = candidate.get("rationale")
    if isinstance(rationale, str):
        texts.append(rationale)
    for key in ("assumptions", "risks"):
        for item in candidate.get(key, []) or []:
            if isinstance(item, str):
                texts.append(item)
    return texts


def disallowed_numeric_tokens(
    candidate: Mapping[str, Any],
    ledger: "ToolLedger",
    *,
    locale: str,
    demand_revision_id: str,
) -> list[Decimal]:
    """Numeric_Tokens in ``rationale``, ``assumptions`` and ``risks`` that nothing allows.

    The only exemption is the digits of ``demandRevisionId`` inside an ``assumptions`` entry
    equal to ``synthetic_assumption(locale, demandRevisionId)`` (A-19). The locale text of
    that entry has no digits, so the whole entry is skipped. The same digits anywhere else
    are scanned like any other text.
    """
    allowed = allowed_numbers(candidate, ledger, demand_revision_id)
    exempt = synthetic_assumption(locale, demand_revision_id)
    rejected: list[Decimal] = []
    rationale = candidate.get("rationale")
    scanned: list[str] = [rationale] if isinstance(rationale, str) else []
    scanned += [
        a for a in candidate.get("assumptions", []) or [] if isinstance(a, str) and a != exempt
    ]
    scanned += [r for r in candidate.get("risks", []) or [] if isinstance(r, str)]
    for text in scanned:
        rejected += [token for token in numeric_tokens(text) if token not in allowed]
    return rejected
