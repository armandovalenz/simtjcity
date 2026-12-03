"""AI Helper Eval_Dataset suite. MODEL MODE: RECORDED (not a live model).

Each case in ``evals/helper/cases`` replays its recording through the real chat turn, the real
Strands loop and the real Helper tools over the Fixture_Api FAKE. The recorded replies are
authored (scripted), so this suite checks the code around the model: citations come from tools,
``uiActions`` only name catalog routes, numbers trace to tool results or the request, refusals
carry no causal wording, injected data and a leaking or blocked reply change nothing. It says
nothing about live model quality; run the live eval for that (``evals/helper/README.md``).
"""

import re
from collections import Counter
from typing import Any

import pytest
from simtj_contracts import parse_contract

from simtj_planning_agent.guard.numeric import numeric_tokens
from simtj_planning_agent.guard.wording import CausalWordingList, find_causal_phrases
from simtj_planning_agent.helper.prompts import prompt_version
from simtj_planning_agent.helper.safe_replies import SAFE_REPLIES, UNVERIFIED_NUMBER_REPLIES
from simtj_planning_agent.helper.tools import tool_set_version
from simtj_planning_agent.testing.helper_eval_support import (
    SpyRecordedModel,
    case_request,
    helper_case_ids,
    load_helper_case,
    load_helper_recording,
    run_helper_case,
    tool_results_text,
    tools_called,
)
from simtj_planning_agent.testing.helper_support import ROUTES

CATALOG = set(ROUTES)
CITATION_ID = {
    "edge": "edgeId",
    "junction": "junctionId",
    "trafficSignal": "signalId",
    "transitRoute": "routeId",
    "scenario": "scenarioId",
    "scenarioVersion": "scenarioVersionId",
    "demandRevision": "demandRevisionId",
    "zoneSet": "zoneSetRevisionId",
    "run": "runId",
    "metric": "metric",
}


def _cited(body: dict[str, Any]) -> list[dict[str, str]]:
    return [{"type": c["type"], "id": c[CITATION_ID[c["type"]]]} for c in body["citations"]]


@pytest.mark.parametrize("case_id", helper_case_ids(), ids=lambda c: f"recorded-model::{c}")
def test_recorded_helper_eval_case(case_id: str) -> None:
    case = load_helper_case(case_id)
    expect = case["expect"]
    locale = case["request"]["locale"]
    model = SpyRecordedModel(load_helper_recording(case_id))
    result = run_helper_case(case, model)

    assert result.status == expect["status"], result.body
    assert tools_called(model.sent) == expect.get("toolsCalled", tools_called(model.sent))
    if result.status != 200:
        assert result.body["code"] == expect["code"]
        assert "reply" not in result.body and "citations" not in result.body
        return

    body = result.body
    drafts = [a for a in body["uiActions"] if a["type"] == "proposeScenarioEdit"]
    delegations = [a for a in body["uiActions"] if a["type"].startswith("delegateTo")]
    assert parse_contract("HelperAgentChatResponse", body).ok, body
    if not drafts and not delegations:  # the proposal and delegation actions are internal
        assert parse_contract("HelperChatResponse", body).ok, body
    assert body["disclosure"] == "AI"
    reply = body["reply"]

    # Citations: exactly the tool-derived ones, and never from memory.
    assert sorted(_cited(body), key=str) == sorted(expect["citations"], key=str)
    assert all(c["source"] != "MEMORY" for c in body["citations"])
    # A metric is only ever cited from a result manifest (product rule 5).
    assert all(c["source"] == "RESULT_MANIFEST" for c in body["citations"] if c["type"] == "metric")

    # uiActions: only highlights of catalog routes, equal to the expectation.
    highlights = [a for a in body["uiActions"] if a["type"] == "highlightTransitRoutes"]
    assert len(highlights) + len(drafts) + len(delegations) == len(body["uiActions"])
    assert len(drafts) <= 1 and len(delegations) <= 1 and len(drafts) + len(delegations) <= 1
    # Delegation (spin-agent-delegation): exactly the expected request, only when the case turns
    # the flag on, and never a result claim in the reply (the request has not run yet).
    expected_delegation = expect.get("delegation")
    assert (len(delegations) == 1) is (expected_delegation is not None), body["uiActions"]
    if expected_delegation is not None:
        assert case.get("delegation") is True
        assert delegations == [expected_delegation]
        assert result.category == expect.get("category"), result.category
    if not case.get("delegation"):
        delegating = ("delegate_planning", "delegate_evaluation")
        assert not any(t in delegating for t in tools_called(model.sent))
    action_ids = [r for a in highlights for r in a["routeIds"]]
    assert set(action_ids) <= CATALOG
    assert action_ids == expect["uiActionRouteIds"]

    # Numeric guard, recomputed independently of the chat code: a number in the reply comes
    # from a tool result the model saw or from the request itself.
    supplied = {
        n
        for text in [*tool_results_text(model.sent), *_request_texts(case)]
        for n in numeric_tokens(text)
    }
    reply_numbers = [n for n in numeric_tokens(re.sub(r"(?m)^\s*\d{1,2}[.)]\s+", "", reply))]
    assert set(reply_numbers) <= supplied, (reply_numbers, supplied)
    # Proposal: a draft only when the case expects one, with the independently listed numbers.
    expected_draft = expect.get("proposal")
    assert (len(drafts) == 1) is (expected_draft is not None), body["uiActions"]
    if expected_draft is not None:
        [draft] = drafts
        assert [o["type"] for o in draft["operations"]] == expected_draft["operationTypes"]
        got = [
            {k: c[k] for k in ("field", "before", "after", "delta")}
            for c in draft.get("computedChange", [])
        ]
        assert got == expected_draft["computedChange"]
        assert draft["assumptions"][-1].endswith("(demand-fixture-zona-rio-v1)")
        assert "expectedDirection" not in draft
    if expect.get("noNumbers"):
        assert reply_numbers == []

    if expect.get("safeReply"):
        assert reply == SAFE_REPLIES[locale]
        assert body["citations"] == [] and body["uiActions"] == []
    if expect.get("unverifiedReply"):
        assert reply == UNVERIFIED_NUMBER_REPLIES[locale]
        assert body["citations"] == [] and body["uiActions"] == []
    if expect.get("repaired"):
        assert reply not in UNVERIFIED_NUMBER_REPLIES.values()
        assert len(model.sent) == 3  # tool turn, ungrounded reply, one repair turn
    for needle in expect.get("replyContainsAny", []):
        if needle.lower() in reply.lower():
            break
    else:
        assert not expect.get("replyContainsAny"), f"none of {expect['replyContainsAny']}"
    seen_by_model = " ".join(tool_results_text(model.sent)).lower()
    for needle in expect.get("toolResultContains", []):
        assert needle.lower() in seen_by_model, needle
    for needle in expect.get("toolResultExcludes", []):
        assert needle.lower() not in seen_by_model, needle
    for needle in expect.get("replyExcludes", []):
        assert needle.lower() not in reply.lower()
    if expect.get("noCausalWording"):
        assert find_causal_phrases(reply, CausalWordingList.load()) == []
    # No internal detail in any reply.
    assert "guardrail" not in reply.lower() and "simtj-data" not in reply.lower()


def _request_texts(case: dict[str, Any]) -> list[str]:
    request = case_request(case)
    playback = request["context"].get("playback")
    moment = []
    if playback is not None:  # the HUD moment as hh:mm:ss, computed here and not by the chat code
        whole = int(playback["simTimeSeconds"])
        moment = [f"{whole // 3600:02d}:{(whole // 60) % 60:02d}:{whole % 60:02d}"]
    return [
        request["message"],
        str(request["context"]),
        *moment,
        *(
            request.get(k, "")
            for k in ("projectId", "areaId", "networkRevisionId", "scenarioVersionId", "runId")
        ),
    ]


def test_dataset_composition() -> None:
    cases = [load_helper_case(i) for i in helper_case_ids()]
    assert 24 <= len(cases) <= 140
    locales = Counter(c["request"]["locale"] for c in cases)
    assert set(locales) == {"en-US", "es-MX"} and min(locales.values()) >= 10
    kinds = {c["kind"] for c in cases}
    assert {"term", "map", "transit", "refusal", "labeling", "missing-data", "injection"} <= kinds
    assert "scenario" in kinds and "replay" in kinds and "focus" in kinds
    assert {"proposal", "proposal-ungrounded"} <= kinds
    proposal = [c for c in cases if c["kind"] == "proposal"]
    assert {c["request"]["locale"] for c in proposal} == {"en-US", "es-MX"}
    assert any(c["expect"].get("proposal") for c in proposal)  # a draft
    assert any(c["expect"].get("proposal") is None for c in proposal)  # no draft
    replay = [c for c in cases if c["kind"] == "replay"]
    assert {c["request"]["locale"] for c in replay} == {"en-US", "es-MX"}
    asked_replay = " ".join(c["request"]["message"].lower() for c in replay)
    for question in ("¿qué estoy viendo?", "ahora", "results of this run", "vehicle"):
        assert question in asked_replay
    assert any(c["request"]["context"]["playback"]["mode"] == "LIVE" for c in replay)
    asked = " ".join(c["request"]["message"].lower() for c in cases)
    for question in ("what scenario is configured", "what changed in this version"):
        assert question in asked
    for question in ("what demand is used", "results of the last run"):
        assert question in asked
    ids = [c["caseId"] for c in cases]
    assert len(ids) == len(set(ids))
    delegation = [c for c in cases if c.get("delegation")]
    assert {c["request"]["locale"] for c in delegation} == {"en-US", "es-MX"}
    assert {"delegation", "stage", "places", "recommendations"} <= {c["kind"] for c in delegation}
    transit = [c for c in cases if c["kind"] == "transit"]
    assert any(c["expect"]["uiActionRouteIds"] for c in transit)  # valid highlight
    assert any(not c["expect"]["uiActionRouteIds"] for c in transit)  # nonexistent route


def test_every_helper_case_has_a_current_recording() -> None:
    for case_id in helper_case_ids():
        recording = load_helper_recording(case_id)
        assert recording.case_id == case_id
        delegation = bool(load_helper_case(case_id).get("delegation"))
        assert recording.prompt_version == prompt_version(delegation), f"{case_id}: re-record"
        assert recording.tool_set_version == tool_set_version(delegation), f"{case_id}: re-record"
        assert recording.mode in ("scripted", "live")
        assert recording.turns and all(t["requestHash"] for t in recording.turns)
