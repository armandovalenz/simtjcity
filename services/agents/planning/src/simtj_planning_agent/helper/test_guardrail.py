"""AI Helper guardrail handling: fail closed without a guardrail, safe reply on intervention.

The scripted model is SYNTHETIC. ``guardrail_turn`` reproduces only the stop reason Bedrock
streams when a guardrail intervenes; it does not prove what the real guardrail blocks.
"""

import logging

import pytest

from simtj_planning_agent.helper.chat import run_helper_chat
from simtj_planning_agent.helper.config import GuardrailConfigError
from simtj_planning_agent.helper.entrypoint import build_live_deps
from simtj_planning_agent.helper.safe_replies import SAFE_REPLIES
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    SUB_A,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scripted_model import guardrail_turn, text_turn, tool_turn

TOKEN = make_token(SUB_A)
SECRET_TEXT = "my-private-question-about-a-person"
LIVE_ENV = {
    "AWS_REGION": "us-west-2",
    "HELPER_MEMORY_ID": "mem-1",
    "SIMTJ_ENV_NAME": "dev",
}


def test_live_deps_fail_closed_without_a_guardrail() -> None:
    with pytest.raises(GuardrailConfigError) as raised:
        build_live_deps(LIVE_ENV)
    assert raised.value.code == "CONFIG"


@pytest.mark.parametrize("locale", ["en-US", "es-MX"])
def test_an_intervention_returns_the_localized_safe_reply(locale: str) -> None:
    deps, _ = make_deps(helper_api(), [guardrail_turn()])
    request = chat_request(locale=locale, message=SECRET_TEXT)
    result = run_helper_chat(request, TOKEN, CORRELATION_ID, deps)
    assert result.status == 200
    assert result.body["reply"] == SAFE_REPLIES[locale]
    assert result.body["citations"] == [] and result.body["uiActions"] == []
    assert result.body["disclosure"] == "AI"
    assert "guardrail" not in str(result.body).lower()


def test_an_intervention_after_tool_calls_drops_citations_and_actions() -> None:
    deps, _ = make_deps(
        helper_api(),
        [
            tool_turn("get_transit_catalog", "t1", {}),
            tool_turn("highlight_transit_routes", "t2", {"routeIds": ["route-synth-1"]}),
            guardrail_turn(),
        ],
    )
    result = run_helper_chat(chat_request(), TOKEN, CORRELATION_ID, deps)
    assert result.status == 200
    assert result.body["citations"] == [] and result.body["uiActions"] == []


def test_the_log_has_a_category_and_no_message_text(caplog: pytest.LogCaptureFixture) -> None:
    deps, _ = make_deps(helper_api(), [guardrail_turn("model words that must not be logged")])
    with caplog.at_level(logging.INFO):
        run_helper_chat(chat_request(message=SECRET_TEXT), TOKEN, CORRELATION_ID, deps)
    logged = "\n".join(r.getMessage() for r in caplog.records)
    assert "GUARDRAIL_INTERVENED" in logged
    assert SECRET_TEXT not in logged and "must not be logged" not in logged


def test_a_normal_turn_is_not_treated_as_an_intervention() -> None:
    deps, _ = make_deps(helper_api(), [text_turn("A junction is where road segments meet.")])
    result = run_helper_chat(chat_request(), TOKEN, CORRELATION_ID, deps)
    assert result.body["reply"].startswith("A junction")
