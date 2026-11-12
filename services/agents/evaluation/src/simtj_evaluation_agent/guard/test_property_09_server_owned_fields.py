"""Feature: ai-evaluation-agent, Property 9: Server-owned report fields always come from the
context.

Validates: Requirements 2.1, 2.2, 3.2, 5.1, 5.2, 5.3, 18.2, 18.9
"""

import json
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.guard.guard import guard_report
from simtj_evaluation_agent.testing.generators import (
    GOALS,
    LOCALES,
    accepted_output,
    comparisons,
    context_for,
    ledger_for,
)

SERVER_OWNED = (
    "schemaVersion",
    "reportId",
    "projectId",
    "comparisonId",
    "baselineRunId",
    "comparisonRunIds",
    "goal",
    "correlationId",
    "createdAt",
    "comparable",
    "comparisonKind",
    "numericDeltasSource",
    "numericDeltasRef",
    "scenarioVersionIds",
    "modelId",
    "promptVersion",
    "toolSetVersion",
    "locale",
    "comparabilityNotes",
)
_JUNK = st.one_of(
    st.text(max_size=20),
    st.integers(-5, 5),
    st.booleans(),
    st.none(),
    st.lists(st.text(max_size=5), max_size=3),
)


@given(
    comparisons(),
    st.sampled_from(LOCALES),
    st.sampled_from(GOALS),
    st.dictionaries(st.sampled_from(SERVER_OWNED), _JUNK),
)
def test_property_9_server_owned_fields_come_from_context(
    c: Any, locale: str, goal: str | None, junk: dict[str, Any]
) -> None:
    ctx = context_for(c, locale, goal)
    output = {**accepted_output(ctx), **junk}
    result = guard_report(json.dumps(output), ctx, ledger_for(c))
    assert result.report is not None, (result.reasons, junk)
    r = result.report
    assert r.report_id == ctx.report_id
    assert r.project_id == ctx.project_id
    assert r.comparison_id == c.comparison_id
    assert r.baseline_run_id == c.baseline_run_id
    assert list(r.comparison_run_ids) == list(c.comparison_run_ids)
    assert r.goal == goal
    assert r.correlation_id == ctx.correlation_id
    assert r.created_at == ctx.created_at
    assert r.comparable is c.comparable
    assert r.comparison_kind == c.comparison_kind
    assert r.numeric_deltas_source == "computed-tool"
    assert r.numeric_deltas_ref == c.comparison_id
    assert [(x.run_id, x.scenario_version_id) for x in r.scenario_version_ids] == list(
        ctx.scenario_version_ids
    )
    assert (r.model_id, r.prompt_version, r.tool_set_version) == (
        ctx.model_id,
        ctx.prompt_version,
        ctx.tool_set_version,
    )
    assert r.locale == locale
    assert list(r.comparability_notes) == list(ctx.comparability_notes)
