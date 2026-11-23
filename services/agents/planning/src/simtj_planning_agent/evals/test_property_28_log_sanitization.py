import logging

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import load_json

from simtj_planning_agent.logging import ALLOWED_LOG_FIELDS, configure_third_party_loggers
from simtj_planning_agent.testing.fakes import CapturingLogger
from simtj_planning_agent.testing.loop_support import run_loop
from simtj_planning_agent.tools.toolset import TOOL_NAMES

COMPLETED_FIELDS = {
    "event",
    "requestId",
    "correlationId",
    "projectId",
    "sourceScenarioVersionId",
    "goal",
    "locale",
    "callerRole",
    "status",
    "failureCategory",
    "attempts",
    "modelId",
    "inputTokens",
    "outputTokens",
    "toolCallCounts",
    "agentLatencyMs",
    "totalLatencyMs",
    "candidateCountKept",
    "candidateCountRejected",
}
markers = st.text("BCDFGHJKLMNPQRSTVWXZ", min_size=10, max_size=10)


class _AllLoggers(logging.Handler):
    """Captures every record that any logger (ours, strands, botocore, httpx) emits."""

    def __init__(self) -> None:
        super().__init__(level=logging.DEBUG)
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(record.getMessage())


@given(
    note_marker=markers,
    token_marker=markers,
    email_marker=markers,
    model_marker=markers,
    tools=st.lists(st.sampled_from(TOOL_NAMES), max_size=4),
    locale=st.sampled_from(["en-US", "es-MX"]),
)
def test_property_28_logs_carry_only_allowed_fields_and_no_sensitive_text(
    note_marker: str,
    token_marker: str,
    email_marker: str,
    model_marker: str,
    tools: list[str],
    locale: str,
) -> None:
    """Feature: ai-planning-agent, Property 28: Logs carry only allowed fields and no sensitive text
    Validates: Requirements 7.1, 7.2
    """
    configure_third_party_loggers()
    root = logging.getLogger()
    every = _AllLoggers()
    root.addHandler(every)
    note = f"Please look at the corridor {note_marker} and write to {email_marker}@example.com"
    try:
        with CapturingLogger() as logs:
            out = run_loop(
                token=f"FAKE-TOKEN-{token_marker}",
                tools=tools,
                locale=locale,
                note=note,
                rationale=f"Consider more green time here {model_marker}.",
            )
    finally:
        root.removeHandler(every)
    assert out["view"]["status"] == "SUCCEEDED"
    captured = every.lines + logs.lines
    for line in captured:
        for marker in (note_marker, token_marker, email_marker, model_marker):
            assert marker not in line
        assert "@example.com" not in line
    for line in logs.lines:
        assert set(load_json(line)) <= ALLOWED_LOG_FIELDS
    completed = logs.events("planning.request.completed")
    assert len(completed) == 1
    assert set(completed[0]) == COMPLETED_FIELDS
