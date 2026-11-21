"""Server-owned report fields (task 6.1, Requirements 2.1, 3.2, 5.1 to 5.3, 14, 18.2, 18.9).

The overlay replaces any model-supplied value for these fields with the value from the context.
Every other model key stays, so an undeclared field still fails the strict Contract (5.8).
"""

from collections.abc import Mapping
from typing import Any

from simtj_evaluation_agent.contracts import CURRENT_SCHEMA_VERSION
from simtj_evaluation_agent.guard.guard import GuardContext


def _limitations(model_value: Any, required: tuple[str, ...]) -> Any:
    if model_value is None:
        return list(required)
    if isinstance(model_value, list) and all(isinstance(x, str) for x in model_value):
        return list(required) + [x for x in dict.fromkeys(model_value) if x not in required]
    return model_value  # invalid shape: left in place so the Contract rejects it


def overlay(document: Mapping[str, Any], ctx: GuardContext) -> dict[str, Any]:
    c = ctx.comparison
    result = dict(document)
    result.update(
        {
            "schemaVersion": CURRENT_SCHEMA_VERSION["EvaluationReport"],
            "reportId": ctx.report_id,
            "projectId": ctx.project_id,
            "comparisonId": c.comparison_id,
            "baselineRunId": c.baseline_run_id,
            "comparisonRunIds": list(c.comparison_run_ids),
            "goal": ctx.goal,
            "correlationId": ctx.correlation_id,
            "createdAt": ctx.created_at,
            "comparable": c.comparable,
            "comparisonKind": c.comparison_kind,
            "numericDeltasSource": "computed-tool",
            "numericDeltasRef": c.comparison_id,
            "scenarioVersionIds": [
                {"runId": run_id, "scenarioVersionId": version_id}
                for run_id, version_id in ctx.scenario_version_ids
            ],
            "modelId": ctx.model_id,
            "promptVersion": ctx.prompt_version,
            "toolSetVersion": ctx.tool_set_version,
            "locale": ctx.locale,
            "comparabilityNotes": list(ctx.comparability_notes),
            "limitations": _limitations(document.get("limitations"), ctx.required_limitations),
        }
    )
    return result
