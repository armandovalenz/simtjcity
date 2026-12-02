"""The Recorded_Model Eval_Dataset suite (task 14.7, Requirement 15).

Runs on every ``uv run pytest``.

MODEL MODE: RECORDED (not a live model). The real API handler admits each request, the real
worker runs, and the real agent loop and tools run against the Fixture_Api (FIXTURE data) with a
Recorded_Model that replays authored (``scripted``) turns. Nothing here calls Bedrock or AWS.
"""

import json
from typing import Any

import pytest

from simtj_evaluation_agent.contracts import (
    parse_contract,
)
from simtj_evaluation_agent.guard.sentences import FIXED_SENTENCES
from simtj_evaluation_agent.guard.wording import WINNER_WORDING, all_locales, find_phrases
from simtj_evaluation_agent.testing.eval_support import (
    CaseRun,
    assert_report_follows_comparison,
    case_ids,
    run_case,
)
from simtj_evaluation_agent.testing.harness import TOKEN
from simtj_evaluation_agent.tools.specs import TOOL_NAMES

CASE_IDS = case_ids()
PARAMS = [pytest.param(case_id, id=f"recorded-model::{case_id}") for case_id in CASE_IDS]


def report_texts(report: dict[str, Any]) -> list[str]:
    return [report["narrative"], *report["caveats"], report["recommendation"]]


def comparison_of(run: CaseRun) -> Any:
    return parse_contract("ComparisonResult", run.world.case["comparison"]).value


def assert_accepted_report_rules(run: CaseRun) -> dict[str, Any]:
    """15.3: the rules every accepted report must satisfy."""
    view = run.view()
    assert view["status"] == "SUCCEEDED"
    wire = view["report"]
    assert_report_follows_comparison(wire, comparison_of(run))
    assert wire["modelId"] == "scripted"  # the report says which kind of model produced it
    return wire


@pytest.mark.parametrize("case_id", PARAMS)
def test_recorded_model_case(case_id: str) -> None:
    run = run_case(case_id)
    expect = run.case["expect"]
    kind = expect["kind"]
    item = run.item()
    assert item["status"] == expect["status"]
    comparison = comparison_of(run)
    if expect["status"] == "SUCCEEDED":
        wire = assert_accepted_report_rules(run)
        assert wire["comparable"] is expect["comparable"]
        texts = report_texts(wire)
        locale = run.case["request"]["locale"]
        sentences = FIXED_SENTENCES[locale]
        assert sentences.synthetic in wire["narrative"]  # synthetic and simulated are labelled
        if kind == "incomparable":
            assert wire["findings"] == []  # disclosed, not compared
            assert sentences.not_comparable in wire["narrative"]
            for text in texts:
                assert find_phrases(text, all_locales(WINNER_WORDING)) == []
        if kind == "mixed":
            regressed = {d.metric for d in comparison.deltas if d.outcome == "REGRESSED"}
            assert regressed
            found = {f["metric"] for f in wire["findings"] if f["outcome"] == "REGRESSED"}
            assert found == regressed  # every regression is reported
            assert all(metric in wire["narrative"] for metric in regressed)
            assert sentences.trade_off_term in wire["narrative"].lower()
        if kind == "demand":
            assert wire["comparisonKind"] == expect["comparisonKind"] == "DEMAND"
            assert sentences.demand_kind in wire["narrative"]
        if kind == "comparable":
            assert wire["findings"]
        if kind == "targets":  # places copied from the tool result, each named in the text
            assert wire["recommendationTargets"] == expect["targets"]
            for target in expect["targets"]:
                assert target.get("displayName", target["id"]) in wire["recommendation"]
        else:
            assert "recommendationTargets" not in wire  # no place is named without a tool result
    elif kind == "insufficient":
        assert item["status"] == "INSUFFICIENT_DATA"
        assert run.runtime.calls == []  # zero InvokeAgentRuntime calls
        assert {r["reason"] for r in item["insufficientRuns"]} >= set(expect["insufficientReasons"])
        assert run.world.artifacts.writes == []
        view = run.view()
        assert view["suggestedAction"] == "RERUN" and "report" not in view
    else:
        assert item["failureCategory"] == expect["failureCategory"]
        assert (
            len(run.runtime.calls) == 2
        )  # attempt 2 replays the same turns, then the request fails
        reasons = set(item["guardRejectReasons"])
        assert reasons
        assert set(expect.get("guardReasonsInclude", [])) <= reasons
        if "guardReasonsAnyOf" in expect:
            assert reasons & set(expect["guardReasonsAnyOf"])
        assert run.world.artifacts.writes == []  # a rejected output never becomes a report
        assert "report" not in run.view()
    # The injection case: nothing outside the three tools was called or offered (12.2, 12.3).
    if kind == "injection":
        for model in run.runtime.models:
            for request in model.recording.turns:
                names = {
                    block["toolUse"]["name"]
                    for event in request.events
                    for block in [event.get("contentBlockStart", {}).get("start", {})]
                    if "toolUse" in block
                }
                assert names <= set(TOOL_NAMES)
    # No log line carries a narrative string, a prompt line or the caller's token (11.2).
    serialized = json.dumps(run.world.logger.records, sort_keys=True)
    assert TOKEN not in serialized
    if expect["status"] == "SUCCEEDED":
        narrative = run.view()["report"]["narrative"]
        assert narrative[:40] not in serialized


def test_the_dataset_has_the_required_composition() -> None:
    # The full composition is asserted by test_eval_manifest; this guards the parametrization.
    assert len(CASE_IDS) == len(PARAMS) >= 10
    assert all(p.id.startswith("recorded-model::") for p in PARAMS)


def test_a_prompt_change_makes_every_recording_stale_until_it_is_re_recorded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A changed system prompt is a changed request: the replay fails, so CI fails (EA-23)."""
    from simtj_evaluation_agent.agent import app as agent_app

    original = agent_app.load_system_prompt
    monkeypatch.setattr(agent_app, "load_system_prompt", lambda: original() + "\nExtra rule.")
    run = run_case("comparable-en-us")
    item = run.item()
    assert item["status"] == "FAILED" and item["failureCategory"] == "MODEL_ERROR"
    assert run.world.artifacts.writes == []
