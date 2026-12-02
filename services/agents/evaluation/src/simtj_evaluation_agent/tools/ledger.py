"""The Tool_Ledger (task 5.6): what the tools actually returned, written only by tool code.

The Output_Guard builds its Tool_Value_Set from ``values`` and checks the manifest digests against
the evidence the worker loaded itself (8.10). The model cannot write to it.
"""

import hashlib
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from simtj_evaluation_agent.contracts import canonical_json
from simtj_evaluation_agent.guard.numeric import numeric_tokens


class LedgerCall(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    tool: str
    ok: bool
    error_code: str | None = None
    result_bytes: int = 0
    truncated: bool = False


def _walk_numbers(node: Any, out: set[Decimal]) -> None:
    if isinstance(node, bool) or node is None:
        return
    if isinstance(node, int):
        out.add(Decimal(node))
    elif isinstance(node, float):
        out.add(Decimal(repr(node)))
    elif isinstance(node, str):
        out.update(numeric_tokens(node))
    elif isinstance(node, Mapping):
        for value in node.values():
            _walk_numbers(value, out)
    elif isinstance(node, list | tuple):
        for item in node:
            _walk_numbers(item, out)


class ToolLedger(BaseModel):
    """Mutable record of tool calls. ``values`` is every numeric value the tools returned."""

    model_config = ConfigDict(extra="forbid")

    calls: list[LedgerCall] = Field(default_factory=list)
    values: set[Decimal] = Field(default_factory=set)
    manifest_digests: dict[str, str] = Field(default_factory=dict)
    # The places ``get_patch_set_diff`` offered (kind, id, networkRevisionId, name, cross
    # streets), written by tool code only: the only targets a report may name (UNRESOLVED_TARGET).
    places: list[dict[str, Any]] = Field(default_factory=list)

    def record_result(self, tool: str, payload: Mapping[str, Any], truncated: bool = False) -> None:
        serialized = canonical_json(payload)
        self.calls.append(
            LedgerCall(
                tool=tool,
                ok=True,
                result_bytes=len(serialized.encode("utf-8")),
                truncated=truncated,
            )
        )
        _walk_numbers(payload, self.values)
        if tool == "get_patch_set_diff":
            for candidate in payload.get("candidates", []):
                self.places.extend(candidate.get("places", []))
        if tool == "get_run_manifests":
            for summary in payload.get("runs", []):
                digest = hashlib.sha256(canonical_json(summary).encode("utf-8")).hexdigest()
                self.manifest_digests[summary["runId"]] = digest

    def record_error(self, tool: str, code: str) -> None:
        """A tool error adds no value (8.6)."""
        self.calls.append(LedgerCall(tool=tool, ok=False, error_code=code))

    def tool_call_counts(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        for call in self.calls:
            counts[call.tool] = counts.get(call.tool, 0) + 1
        return counts


def manifest_digest(summary: Mapping[str, Any]) -> str:
    """The digest the ledger stores for one manifest summary."""
    return hashlib.sha256(canonical_json(summary).encode("utf-8")).hexdigest()
