"""Plain-dict tool specs for the three read-only Evaluation_Tools (task 2.2, 8.1, 8.2).

No Strands import, so the API zip computes the same ``TOOL_SET_VERSION`` as the runtime image.
Each tool takes no model-controlled argument: scope comes from the invocation payload only (8.2).
"""

from typing import Any, Final

SHAPING_VERSION: Final = "shaping@2"

_EMPTY_INPUT_SCHEMA: Final[dict[str, Any]] = {
    "type": "object",
    "properties": {},
    "additionalProperties": True,
}

TOOL_NAMES: Final = ("get_comparison_result", "get_run_manifests", "get_patch_set_diff")

TOOL_SPECS: Final[tuple[dict[str, Any], ...]] = (
    {
        "name": "get_comparison_result",
        "description": (
            "Return the computed ComparisonResult bound to this request: deltas, outcomes, "
            "mismatches, provenance, disclosures and limitations. Takes no arguments."
        ),
        "inputSchema": _EMPTY_INPUT_SCHEMA,
    },
    {
        "name": "get_run_manifests",
        "description": (
            "Return a short summary of the result manifest of each run in the bound comparison. "
            "Takes no arguments."
        ),
        "inputSchema": _EMPTY_INPUT_SCHEMA,
    },
    {
        "name": "get_patch_set_diff",
        "description": (
            "Return, per candidate run, the operations that differ from the baseline patch set, "
            "and the places those operations act on (kind, id, networkRevisionId, displayName "
            "and crossStreets, from the network data; a place with no street name has no "
            "displayName). Takes no arguments."
        ),
        "inputSchema": _EMPTY_INPUT_SCHEMA,
    },
)
