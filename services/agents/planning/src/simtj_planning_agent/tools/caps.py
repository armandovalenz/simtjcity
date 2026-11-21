"""Byte caps and data-free tool errors (Requirements 2.2, 2.9)."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from simtj_contracts.canonical_json import canonical_json

from simtj_planning_agent.limits import TOOL_MAX_RESPONSE_BYTES

type ToolPayload = dict[str, Any]


def payload_size(value: ToolPayload) -> int:
    return len(canonical_json(value).encode("utf-8"))


def _list_fields(value: ToolPayload) -> list[str]:
    return sorted(k for k, v in value.items() if isinstance(v, list))


def _lengths_after(lengths: dict[str, int], order: Sequence[str], removals: int) -> dict[str, int]:
    """Lengths once ``removals`` elements went, one at a time, from the longest list.

    Ties go to the earlier field in ``order``. The sequence depends on counts only, so the
    smallest sufficient number of removals can be found by bisection.
    """
    current = dict(lengths)
    for _ in range(removals):
        name = max(order, key=lambda n: (current[n], -order.index(n)))
        if current[name] == 0:
            break
        current[name] -= 1
    return current


def cap_result(value: ToolPayload, max_bytes: int = TOOL_MAX_RESPONSE_BYTES) -> ToolPayload:
    """Keep ``canonical_json(value)`` within ``max_bytes`` by dropping list tails (2.9).

    Elements go from the end of the longest list field, one at a time, ties in field-name
    order, until the serialized size fits. Every kept list is a prefix of the original.
    ``truncated`` is true when anything was dropped here or by an earlier count limit.
    A value that already fits is returned unchanged (equal), so exactly ``max_bytes`` is not
    truncated and one byte more is.
    """
    if payload_size(value) <= max_bytes:
        return dict(value)
    order = _list_fields(value)
    lengths = {n: len(value[n]) for n in order}
    total = sum(lengths.values())

    def build(removals: int) -> ToolPayload:
        kept = _lengths_after(lengths, order, removals)
        out = dict(value)
        for name in order:
            out[name] = value[name][: kept[name]]
        out["truncated"] = True
        return out

    # At least one element goes: a value over the cap is truncated by dropping, never by a flag.
    low, high = (1, max(total, 1))
    while low < high:
        mid = (low + high) // 2
        if payload_size(build(mid)) <= max_bytes:
            high = mid
        else:
            low = mid + 1
    return build(low)


@dataclass(frozen=True, slots=True)
class HttpOutcome:
    """Result of one SimTJ read: a status code (``None`` for a timeout) and a parsed body."""

    status: int | None
    body: Any = None
    timed_out: bool = False


_ERROR_BY_STATUS = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND"}


def to_tool_error(outcome: HttpOutcome) -> ToolPayload | None:
    """``None`` for a 2xx; otherwise ``{"error": {"code": ...}}`` with no body field (2.2).

    401, 403 and 404 map to ``UNAUTHENTICATED``, ``FORBIDDEN`` and ``NOT_FOUND``; every other
    status and every timeout is ``SERVICE_UNAVAILABLE``. The response body is never read.
    """
    if not outcome.timed_out and outcome.status is not None and 200 <= outcome.status <= 299:
        return None
    if outcome.timed_out or outcome.status is None:
        return {"error": {"code": "SERVICE_UNAVAILABLE"}}
    return {"error": {"code": _ERROR_BY_STATUS.get(outcome.status, "SERVICE_UNAVAILABLE")}}
