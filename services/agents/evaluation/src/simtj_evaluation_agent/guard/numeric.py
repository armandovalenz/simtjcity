"""The Numeric_Token rule (tasks 5.5 and 6.5, 3.7, 18.6).

Every number in report text must be a value that a tool returned or that appeared in the invocation
context. Numbers inside known IDs are masked first. Values compare as ``Decimal``, so ``12.40``
and ``12.4`` are one value. The rule is the same in both locales.
"""

import re
from collections.abc import Iterable, Sequence
from decimal import Decimal
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from simtj_evaluation_agent.guard.guard import GuardContext
    from simtj_evaluation_agent.tools.ledger import ToolLedger

# A minus sign counts only when no letter, digit or "." comes before it, so "D-02" yields 02.
# The design's two alternatives plus a third for a leading-dot decimal (".5"), which the design's
# expression would skip: stricter, never looser.
NUMERIC_TOKEN: Final = re.compile(
    r"(?<![0-9A-Za-z.])-?[0-9]+(?:\.[0-9]+)?"
    r"|(?<=[0-9A-Za-z])[0-9]+(?:\.[0-9]+)?"
    r"|(?<![0-9A-Za-z.])-?\.[0-9]+"
)


def numeric_tokens(text: str) -> list[Decimal]:
    """Maximal numeric tokens of ``text`` as ``Decimal`` values, in order."""
    return [Decimal(match.group(0)) for match in NUMERIC_TOKEN.finditer(text)]


def mask_ids(text: str, ids: Iterable[str]) -> str:
    """Replace each occurrence of a known ID, longest first, with one space."""
    ordered = sorted({i for i in ids if i}, key=lambda value: (-len(value), value))
    if not ordered:
        return text
    return re.sub("|".join(re.escape(i) for i in ordered), " ", text)


def tool_value_set(ledger: "ToolLedger", ctx: "GuardContext") -> frozenset[Decimal]:
    """Ledger values, context values and the absolute value of each negative (EA-10)."""
    base = set(ledger.values) | set(ctx.context_values)
    return frozenset(base | {abs(v) for v in base if v < 0})


def disallowed_numeric_tokens(
    texts: Sequence[str], ledger: "ToolLedger", ctx: "GuardContext"
) -> list[Decimal]:
    """Numeric tokens of ``texts`` (after ID masking) that are outside the Tool_Value_Set."""
    allowed = tool_value_set(ledger, ctx)
    bad: list[Decimal] = []
    for text in texts:
        for token in numeric_tokens(mask_ids(text, ctx.id_strings)):
            if token not in allowed:
                bad.append(token)
    return bad
