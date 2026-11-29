"""Task 16.1 (A-25): reproduce the logged ``UNGROUNDED_NUMBER`` pattern of the Helper chat.

MODEL MODE: RECORDED, ``modelId`` ``scripted``. The replies in ``evals/helper/cases/ungrounded-*``
are AUTHORED hypotheses of what the live model writes for "increase green time to 100 s" style
requests. They are not captured production output: production logs carry no token text (7.2), so
the real offending tokens cannot be recovered. What these cases do show, against the real chat
turn, tools and numeric guard, is that each class of reply number below ends in the safe
``UNGROUNDED_NUMBER`` reply, and which class each offending token belongs to.

Token classes: ``message-number`` (in the user message but rejected), ``unit-conversion`` (the
message number times or divided by 60 or 3600), ``derived`` (a sum or difference of grounded
numbers) and ``other`` (a percentage, a spelled-out number, anything else).

Validates: Requirements 17.20, 17.23, A-25.
"""

from decimal import Decimal
from itertools import product

import pytest

from simtj_planning_agent.guard.numeric import numeric_tokens
from simtj_planning_agent.helper.reply_guard import disallowed_number_tokens
from simtj_planning_agent.helper.safe_replies import UNVERIFIED_NUMBER_REPLIES
from simtj_planning_agent.testing.helper_eval_support import (
    SpyRecordedModel,
    case_request,
    helper_case_ids,
    load_helper_case,
    load_helper_recording,
    run_helper_case,
    tool_results_text,
)

CASE_IDS = [c for c in helper_case_ids() if c.startswith("ungrounded-")]
CONVERSIONS = (Decimal(60), Decimal(3600), Decimal(1) / Decimal(60))


def classify(token: str, message: set[Decimal], tools: set[Decimal]) -> str:
    """The class of one offending token, from the numbers that were available to the model."""
    value = Decimal(token.replace(",", ""))
    if value in message:
        return "message-number"
    if any(value == m * factor for m in message for factor in CONVERSIONS):
        return "unit-conversion"
    pool = message | tools
    if any(value in (a + b, a - b) for a, b in product(pool, repeat=2)) or any(
        value == a - b + c for a, b, c in product(pool, repeat=3)
    ):
        return "derived"
    return "other"


def _supplied(case: dict, model: SpyRecordedModel) -> tuple[set[Decimal], set[Decimal]]:
    request = case_request(case)
    message_texts = [request["message"], str(request["context"])]
    message = {n for t in message_texts for n in numeric_tokens(t)}
    tools = {n for t in tool_results_text(model.sent) for n in numeric_tokens(t)}
    return message, tools


def test_the_reproduction_cases_exist() -> None:
    assert len(CASE_IDS) == 4
    locales = {load_helper_case(c)["request"]["locale"] for c in CASE_IDS}
    assert locales == {"en-US", "es-MX"}


@pytest.mark.parametrize("case_id", CASE_IDS)
def test_recording_is_scripted_and_current(case_id: str) -> None:
    recording = load_helper_recording(case_id)
    assert recording.mode == "scripted" and recording.model_id == "scripted"


@pytest.mark.parametrize("case_id", CASE_IDS)
def test_logged_pattern_ends_in_the_safe_reply_with_token_classes(case_id: str) -> None:
    case = load_helper_case(case_id)
    model = SpyRecordedModel(load_helper_recording(case_id))
    result = run_helper_case(case, model)

    # Same outcome as production: HTTP 200, the localized safe reply, nothing else.
    locale = case["request"]["locale"]
    assert result.status == 200 and result.category == "UNGROUNDED_NUMBER"
    assert result.body["reply"] == UNVERIFIED_NUMBER_REPLIES[locale]
    assert result.body["citations"] == [] and result.body["uiActions"] == []

    # The offending tokens of the first authored reply, by class (recorded per case).
    message, tools = _supplied(case, model)
    first_reply = next(t["text"] for t in case["turns"] if "text" in t)
    tokens = disallowed_number_tokens(first_reply, message | tools)
    classes = {t: classify(t, message, tools) for t in tokens}
    assert classes == case["expect"]["offendingTokenClasses"]
    assert "message-number" not in classes.values()


def test_classifier_examples() -> None:
    message, tools = {Decimal(2)}, {Decimal(39)}
    assert classify("120", message, tools) == "unit-conversion"
    assert classify("41", message, tools) == "derived"  # 39 + 2
    assert classify("33", message, tools) == "other"
    assert classify("2", message, tools) == "message-number"
