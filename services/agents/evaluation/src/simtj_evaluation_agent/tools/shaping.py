"""Allowlist shaping of tool results (task 5.1, 8.3 to 8.5, 12.4).

Only ID-shaped fields and numbers are returned. Names, notes, descriptions and labels never
reach the model, so user free text cannot enter its context. Returned strings pass through
unchanged.
"""

from collections.abc import Mapping, Sequence
from typing import Any, Final

from simtj_evaluation_agent.contracts import (
    COMPARABILITY_FIELDS,
    PatchSet,
    ResultManifest,
    Run,
    canonical_json,
    to_wire,
)
from simtj_evaluation_agent.limits import MAX_DIFF_OPERATIONS_PER_CANDIDATE

MANIFEST_SUMMARY_FIELDS: Final = (
    "runId",
    "status",
    "scenarioVersionId",
    *COMPARABILITY_FIELDS,
    "routability",
    "completedAt",
)
_TARGET_FIELDS: Final = ("edgeId", "junctionId", "routeId")


def comparison_payload(comparison: Any) -> dict[str, Any]:
    """The stored ComparisonResult, unchanged (8.3)."""
    return comparison if isinstance(comparison, dict) else to_wire(comparison)


def manifest_summary(run: Run | Any, manifest: ResultManifest | Any) -> dict[str, Any]:
    """Exactly the 8.4 fields. ``completedAt`` is the run's terminal ``updatedAt``: the result
    manifest carries no completion timestamp (deviation noted in the task report)."""
    wire = to_wire(manifest)
    run_wire = to_wire(run)
    summary: dict[str, Any] = {
        "runId": wire["runId"],
        "status": run_wire["status"],
        "scenarioVersionId": wire["scenarioVersionId"],
    }
    for field in COMPARABILITY_FIELDS:
        summary[field] = wire[field]
    summary["routability"] = wire["routability"]
    summary["completedAt"] = run_wire["updatedAt"]
    return summary


def operation_target(operation: Mapping[str, Any]) -> dict[str, str]:
    """The single ``edgeId``, ``junctionId`` or ``routeId`` field of an operation."""
    return {key: operation[key] for key in _TARGET_FIELDS if key in operation}


def _operations(patch_set: PatchSet | Mapping[str, Any]) -> list[Mapping[str, Any]]:
    wire = patch_set if isinstance(patch_set, Mapping) else to_wire(patch_set)
    return list(wire["operations"])


def patch_set_diff(
    baseline: PatchSet | Mapping[str, Any],
    candidate: PatchSet | Mapping[str, Any],
    limit: int = MAX_DIFF_OPERATIONS_PER_CANDIDATE,
) -> dict[str, Any]:
    """Candidate operations whose canonical JSON is absent from the baseline, in candidate order."""
    seen = {canonical_json(op) for op in _operations(baseline)}
    differing = [op for op in _operations(candidate) if canonical_json(op) not in seen]
    kept = differing[:limit]
    return {
        "operations": [
            {"opId": op["opId"], "type": op["type"], **operation_target(op)} for op in kept
        ],
        "truncated": len(differing) > limit,
    }


def run_manifest_payload(summaries: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    return {"runs": [dict(s) for s in summaries]}
