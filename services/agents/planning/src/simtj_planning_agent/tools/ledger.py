"""Tool_Ledger (Requirements 3.7, 7.1).

Records one entry per tool call and collects every Numeric_Token the tools returned, so the
Output_Guard can tell a number the model read from a number it invented. Only tool code writes
to a ledger; the model has no path to it.
"""

from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from simtj_planning_agent.guard.numeric import numeric_tokens


@dataclass(frozen=True, slots=True)
class LedgerEntry:
    tool: str
    ok: bool
    result_bytes: int = 0
    truncated: bool = False
    error_code: str | None = None


def _collect(value: Any, out: set[Decimal]) -> None:
    """Numbers of a serialized result: JSON numbers, and digits inside string values."""
    if isinstance(value, bool) or value is None:
        return
    if isinstance(value, int):
        out.add(Decimal(value))
    elif isinstance(value, float):
        out.add(Decimal(repr(value)))
    elif isinstance(value, str):
        out.update(numeric_tokens(value))
    elif isinstance(value, dict):
        for item in value.values():  # keys are schema names, not data
            _collect(item, out)
    elif isinstance(value, list | tuple):
        for item in value:
            _collect(item, out)


class ToolLedger:
    """Append-only record of tool calls and the numbers they returned."""

    def __init__(self) -> None:
        self._entries: list[LedgerEntry] = []
        self._numbers: set[Decimal] = set()

    @property
    def entries(self) -> tuple[LedgerEntry, ...]:
        return tuple(self._entries)

    @property
    def allowed_numbers(self) -> frozenset[Decimal]:
        return frozenset(self._numbers)

    def record(
        self,
        tool: str,
        *,
        ok: bool,
        result: Any = None,
        result_bytes: int = 0,
        truncated: bool = False,
        error_code: str | None = None,
    ) -> None:
        """Record a call. Numbers are added only for a successful call."""
        self._entries.append(LedgerEntry(tool, ok, result_bytes, truncated, error_code))
        if ok:
            _collect(result, self._numbers)

    def to_wire(self) -> dict[str, Any]:
        """JSON form for the runtime -> worker response. Numbers travel as decimal strings."""
        return {
            "entries": [
                {
                    "tool": e.tool,
                    "ok": e.ok,
                    "resultBytes": e.result_bytes,
                    "truncated": e.truncated,
                    **({"errorCode": e.error_code} if e.error_code is not None else {}),
                }
                for e in self._entries
            ],
            "allowedNumbers": sorted(str(n) for n in self._numbers),
        }

    @classmethod
    def from_wire(cls, doc: Any) -> "ToolLedger":
        """Rebuild a ledger the runtime's tool code produced. Raises ``ValueError`` on bad shape."""
        if not isinstance(doc, dict) or set(doc) != {"entries", "allowedNumbers"}:
            raise ValueError("tool ledger has the wrong shape")
        ledger = cls()
        for raw in doc["entries"]:
            if not isinstance(raw, dict) or not isinstance(raw.get("tool"), str):
                raise ValueError("tool ledger entry has the wrong shape")
            ledger._entries.append(
                LedgerEntry(
                    tool=raw["tool"],
                    ok=bool(raw.get("ok")),
                    result_bytes=int(raw.get("resultBytes", 0)),
                    truncated=bool(raw.get("truncated", False)),
                    error_code=raw.get("errorCode"),
                )
            )
        for value in doc["allowedNumbers"]:
            if not isinstance(value, str):
                raise ValueError("allowed number must be a decimal string")
            ledger._numbers.add(Decimal(value))
        return ledger

    def tool_call_counts(self) -> dict[str, int]:
        """Calls per tool name, for the final log line (7.1)."""
        counts: dict[str, int] = {}
        for entry in self._entries:
            counts[entry.tool] = counts.get(entry.tool, 0) + 1
        return counts
