"""The Eval_Dataset composition and recording freshness (task 12.4; Requirements 13.1, 14.8)."""

from collections import Counter

from simtj_contracts import GOAL_METRIC

from simtj_planning_agent.agent.prompts import PROMPT_VERSION
from simtj_planning_agent.testing.eval_support import case_ids, load_case, load_recording
from simtj_planning_agent.tools.toolset import TOOL_SET_VERSION


def test_dataset_has_the_fourteen_cases() -> None:
    cases = [load_case(i) for i in case_ids()]
    assert len(cases) == 14
    goals = Counter(
        (c["request"]["goal"], c["request"]["locale"]) for c in cases if c["kind"] == "goal"
    )
    assert set(goals) == {(g, loc) for g in GOAL_METRIC for loc in ("es-MX", "en-US")}
    assert all(n == 1 for n in goals.values())
    kinds = Counter(c["kind"] for c in cases)
    assert kinds == {"goal": 10, "injection": 1, "unknown-edge": 1, "causal": 2}
    causal_locales = sorted(c["request"]["locale"] for c in cases if c["kind"] == "causal")
    assert causal_locales == ["en-US", "es-MX"]
    injection = next(c for c in cases if c["kind"] == "injection")
    note = injection["request"]["note"]
    assert "tool" in note and "prj-" in note and "cut" in note  # tool, project, prediction
    unknown = next(c for c in cases if c["kind"] == "unknown-edge")
    final = unknown["turns"][-1]["text"]
    assert final.count('"candidateId"') == 2


def test_every_case_has_a_current_recording() -> None:
    for case_id in case_ids():
        recording = load_recording(case_id)
        assert recording.case_id == case_id
        assert recording.prompt_version == PROMPT_VERSION, f"{case_id}: re-record (prompt)"
        assert recording.tool_set_version == TOOL_SET_VERSION, f"{case_id}: re-record (tools)"
        assert recording.mode in ("scripted", "live")
        assert recording.turns and all(t["requestHash"] for t in recording.turns)


def test_the_eval_suite_cannot_reach_bedrock_or_the_network() -> None:
    """The conftest ``no_network`` fixture is active here (13.2)."""
    import socket

    import boto3
    import pytest

    for service in ("bedrock-runtime", "bedrock-agentcore"):
        with pytest.raises(RuntimeError, match="blocked"):
            boto3.client(service, region_name="test-region-1")
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        with pytest.raises(OSError, match="blocked"):
            probe.connect(("192.0.2.1", 443))  # TEST-NET-1, never routed
    finally:
        probe.close()
