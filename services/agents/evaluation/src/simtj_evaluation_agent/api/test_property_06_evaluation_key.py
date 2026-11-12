"""Feature: ai-evaluation-agent, Property 6: The Evaluation_Key is deterministic and reuses one
report.
Validates: Requirements 7.1, 7.7

The test asserts the key, the API's 200 reuse path and, through the real worker (task 11.5), that
two requests sharing one Evaluation_Key end with one ``reportId`` and one stored object.
"""

import hashlib
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.api.evaluation_key import evaluation_key
from simtj_evaluation_agent.contracts import GOAL_METRIC, canonical_json
from simtj_evaluation_agent.testing.harness import (
    COMPARISON_ID,
    PROJECT_ID,
    ApiWorld,
    WorkerWorld,
    create_body,
    seed_succeeded,
)
from simtj_evaluation_agent.versions import PROMPT_VERSION, TOOL_SET_VERSION

_GOALS = st.sampled_from((None, *GOAL_METRIC))
_LOCALES = st.sampled_from(("en-US", "es-MX"))
_TEXT = st.text(alphabet="abcdef0123456789@+.", min_size=1, max_size=20)


@given(goal=_GOALS, locale=_LOCALES, other_goal=_GOALS, other_locale=_LOCALES, v=_TEXT)
def test_property_6_key_is_deterministic_and_reuses_one_report(
    goal: str | None, locale: str, other_goal: str | None, other_locale: str, v: str
) -> None:
    inputs: dict[str, Any] = {
        "projectId": PROJECT_ID,
        "comparisonId": COMPARISON_ID,
        "goal": goal,
        "locale": locale,
        "promptVersion": PROMPT_VERSION,
        "toolSetVersion": TOOL_SET_VERSION,
    }
    expected = hashlib.sha256(canonical_json(inputs).encode()).hexdigest()
    key = evaluation_key(PROJECT_ID, COMPARISON_ID, goal, locale, PROMPT_VERSION, TOOL_SET_VERSION)
    assert key == expected
    # Any one of the six inputs changes the key; the model ID is not an input (A-08).
    changed = {
        "goal": evaluation_key(
            PROJECT_ID, COMPARISON_ID, other_goal, locale, PROMPT_VERSION, TOOL_SET_VERSION
        ),
        "locale": evaluation_key(
            PROJECT_ID, COMPARISON_ID, goal, other_locale, PROMPT_VERSION, TOOL_SET_VERSION
        ),
        "prompt": evaluation_key(
            PROJECT_ID, COMPARISON_ID, goal, locale, PROMPT_VERSION + v, TOOL_SET_VERSION
        ),
        "tools": evaluation_key(
            PROJECT_ID, COMPARISON_ID, goal, locale, PROMPT_VERSION, TOOL_SET_VERSION + v
        ),
        "comparison": evaluation_key(
            PROJECT_ID,
            "cmp-" + v.replace("@", "a").replace("+", "b").replace(".", "c"),
            goal,
            locale,
            PROMPT_VERSION,
            TOOL_SET_VERSION,
        ),
        "project": evaluation_key(
            "prj-other", COMPARISON_ID, goal, locale, PROMPT_VERSION, TOOL_SET_VERSION
        ),
    }
    assert changed["goal"] == key if other_goal == goal else changed["goal"] != key
    assert changed["locale"] == key if other_locale == locale else changed["locale"] != key
    assert all(changed[n] != key for n in ("prompt", "tools", "project", "comparison"))

    # Reuse: a claimed key answers 200 with the holder's request, and nothing new is written.
    world = ApiWorld()
    seed_succeeded(world, "req-kholder", goal=goal, locale=locale, with_artifact=False)
    world.store.seed(_key_item(world, key, goal, locale))
    before_requests = {k for k in world.store.snapshot() if k[0].startswith("EVALREQ#")}
    status, body = world.post(
        create_body(locale=locale, **({"goal": goal} if goal else {})), idempotency_key="k" * 16
    )
    assert (status, body["requestId"], body["status"]) == (200, "req-kholder", "SUCCEEDED")
    assert world.worker.events == []
    assert {k for k in world.store.snapshot() if k[0].startswith("EVALREQ#")} == before_requests

    # The reportId part (7.1, 7.7): two requests with one key persist as one report.
    worker = WorkerWorld()
    first, second = worker.queue(goal=goal, locale=locale), worker.queue(goal=goal, locale=locale)
    worker.runtime._script.append(worker.ok_response(goal=goal, locale=locale))
    worker.run(first)
    worker.run(second)
    a, b = worker.item(first), worker.item(second)
    assert (a["status"], b["status"]) == ("SUCCEEDED", "SUCCEEDED")
    assert a["reportId"] == b["reportId"] and a["resultS3Key"] == b["resultS3Key"]
    assert len(worker.artifacts.writes) == 1 and len(worker.runtime.calls) == 1


def _key_item(world: ApiWorld, key: str, goal: str | None, locale: str) -> dict[str, Any]:
    from simtj_evaluation_agent.items import evaluation_key_item

    return evaluation_key_item(
        comparison_id=COMPARISON_ID,
        evaluation_key=key,
        project_id=PROJECT_ID,
        request_id="req-kholder",
        report_id="rep-kholder",
        result_s3_key="projects/prj-tijuana/ai/evaluations/rep-kholder/report.json",
        result_checksum="sha256:" + "0" * 64,
        goal=goal,
        locale=locale,
        created_at=world.clock.now_iso(),
    )
