"""Count and byte caps on tool results and the tool error mapping (task 5.3, 8.6 to 8.8)."""

import copy
from collections.abc import Collection, Mapping, Sequence
from typing import Any, Final, NamedTuple

from simtj_evaluation_agent.contracts import canonical_json
from simtj_evaluation_agent.limits import TOOL_MAX_RESPONSE_BYTES

COMPARISON_PROTECTED: Final = frozenset({"deltas", "mismatches"})
COMPARISON_TRIM_ORDER: Final = (
    "demandTotals",
    "provenance",
    "disclosures",
    "limitations",
    "labels",
)


class HttpOutcome(NamedTuple):
    """The status of a SimTJ read, without its body (8.6: no field of an error body is kept)."""

    status: int | None
    timed_out: bool = False


def size_bytes(value: Any) -> int:
    return len(canonical_json(value).encode("utf-8"))


def _lists(node: Any, path: tuple[str | int, ...], out: list[tuple[tuple[str | int, ...], list]]):
    if isinstance(node, dict):
        for key, value in node.items():
            if isinstance(value, list):
                out.append(((*path, key), value))
            _lists(value, (*path, key), out)
    elif isinstance(node, list):
        for index, item in enumerate(node):
            _lists(item, (*path, index), out)


def _owner(root: Any, path: tuple[str | int, ...]) -> Any:
    node = root
    for step in path[:-1]:
        node = node[step]
    return node


def cap_result(
    value: Mapping[str, Any],
    protected: Collection[str],
    max_bytes: int = TOOL_MAX_RESPONSE_BYTES,
    trim_order: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Drop elements from the END of unprotected lists until the result fits, set ``truncated``.

    Without ``trim_order`` the longest unprotected list loses its last element first. With it, the
    named top-level lists are emptied in that order. Kept lists are always prefixes of the
    input lists. A list under a protected top-level key is never shortened.
    """
    result: dict[str, Any] = copy.deepcopy(dict(value))
    while size_bytes(result) > max_bytes:
        candidates: list[tuple[tuple[str | int, ...], list]] = []
        _lists(result, (), candidates)
        candidates = [(p, v) for p, v in candidates if p[0] not in protected and v]
        if not candidates:
            break
        if trim_order is not None:
            ranked = [c for name in trim_order for c in candidates if c[0] == (name,)]
            if not ranked:
                break
            path, target = ranked[0]
        else:
            path, target = max(candidates, key=lambda c: (len(c[1]), -len(c[0])))
        excess = size_bytes(result) - max_bytes
        biggest = max(size_bytes(item) for item in target)
        for _ in range(min(len(target), max(1, excess // biggest))):
            target.pop()
        result["truncated"] = True  # set now so its bytes count against the cap
        owner = _owner(result, path)
        if isinstance(owner, dict) and "truncated" in owner:
            owner["truncated"] = True
    return result


def cap_comparison(
    payload: Mapping[str, Any], max_bytes: int = TOOL_MAX_RESPONSE_BYTES
) -> dict[str, Any]:
    """Cap a ComparisonResult payload, or return the ``COMPARISON_TOO_LARGE`` tool error (8.8)."""
    protected = {key: payload[key] for key in COMPARISON_PROTECTED if key in payload}
    if size_bytes(protected) > max_bytes:
        return {"error": {"code": "COMPARISON_TOO_LARGE"}}
    return cap_result(payload, COMPARISON_PROTECTED, max_bytes, COMPARISON_TRIM_ORDER)


def to_tool_error(outcome: HttpOutcome) -> dict[str, Any] | None:
    """Map a failed read to ``{ error: { code } }`` with no data (8.6). ``None`` for a 2xx."""
    status = outcome.status
    if not outcome.timed_out and status is not None and 200 <= status < 300:
        return None
    codes = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND"}
    code = "SERVICE_UNAVAILABLE" if outcome.timed_out or status is None else codes.get(status)
    return {"error": {"code": code or "SERVICE_UNAVAILABLE"}}
