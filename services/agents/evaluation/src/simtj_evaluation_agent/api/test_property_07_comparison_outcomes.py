"""Feature: ai-evaluation-agent, Property 7: Comparison_Service outcomes map to one admission
result.
Validates: Requirements 1.7, 1.8, 6.4
"""

from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.api.comparison_client import (
    Insufficient,
    Ok,
    PassThrough,
    Unavailable,
    map_comparison_response,
)
from simtj_evaluation_agent.testing.harness import COMPARISON_ID, ApiWorld

BASELINE = "run-baseline0"
CANDIDATES = ["run-candidate0", "run-candidate1", "run-candidate2"]
PAIR = {"baselineRunId": BASELINE, "comparisonRunIds": CANDIDATES, "locale": "en-US"}
_STATUSES = ("FAILED", "CANCELLED", "RUNNING", "QUEUED")
_PATHS = ("/baselineRunId", "/comparisonRunIds/0", "/comparisonRunIds/1", "/comparisonRunIds/2")
_RUN_FOR_PATH = dict(zip(_PATHS, (BASELINE, *CANDIDATES), strict=True))


def _envelope(code: str, errors: list[dict[str, str]] | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {
        "code": code,
        "message": "m",
        "correlationId": "11111111-2222-3333-4444-555555555555",
        "retryable": False,
    }
    if errors:
        body["fieldErrors"] = errors
    return body


def _field_error(path: str, code: str, status: str) -> dict[str, str]:
    return {"path": path, "code": code, "message": f"Run status is {status}."}


@st.composite
def responses(draw: st.DrawFn) -> tuple[int | None, Any, bool]:
    kind = draw(st.sampled_from(("ok", "insufficient", "mixed", "other4xx", "5xx", "timeout")))
    if kind == "ok":
        return draw(st.sampled_from((200, 201))), {"comparisonId": COMPARISON_ID}, False
    if kind in ("insufficient", "mixed"):
        paths = draw(st.lists(st.sampled_from(_PATHS), min_size=1, max_size=4, unique=True))
        errors = [
            _field_error(p, "RUN_NOT_SUCCEEDED", draw(st.sampled_from(_STATUSES))) for p in paths
        ]
        if kind == "mixed":
            errors.append({"path": "/x", "code": "REQUIRED", "message": "m"})
        return 400, _envelope("VALIDATION_ERROR", errors), False
    if kind == "other4xx":
        status = draw(st.sampled_from((400, 403, 404, 409, 422)))
        return status, _envelope("NOT_FOUND" if status == 404 else "VALIDATION_ERROR"), False
    if kind == "5xx":
        return draw(st.sampled_from((500, 502, 503))), _envelope("INTERNAL_ERROR"), False
    return None, None, True


def reference(status: int | None, body: Any, timed_out: bool) -> str:
    """Independent classification of a raw Comparison_Service response."""
    if timed_out or status is None or status >= 500:
        return "unavailable"
    if status in (200, 201):
        return "ok"
    errors = body.get("fieldErrors") or []
    if status == 400 and errors and all(e["code"] == "RUN_NOT_SUCCEEDED" for e in errors):
        return "insufficient"
    return "pass-through"


@given(responses())
def test_property_7_comparison_outcomes_map_to_one_admission_result(
    response: tuple[int | None, Any, bool],
) -> None:
    status, body, timed_out = response
    outcome = map_comparison_response(
        status, body, baseline_run_id=BASELINE, comparison_run_ids=CANDIDATES, timed_out=timed_out
    )
    expected = reference(status, body, timed_out)
    world = ApiWorld()
    world.script(outcome)
    before = world.store.snapshot()
    code, answer = world.post(PAIR)
    if expected == "ok":
        assert outcome == Ok(COMPARISON_ID)
        assert (code, answer["status"]) == (202, "QUEUED") and len(world.worker.events) == 1
        item = world.store.get_item(f"EVALREQ#{answer['requestId']}", "META")
        assert item is not None and item["comparisonId"] == COMPARISON_ID
    elif expected == "insufficient":
        assert isinstance(outcome, Insufficient)
        assert dict(outcome.runs) == {
            _RUN_FOR_PATH[e["path"]]: e["message"].removeprefix("Run status is ").removesuffix(".")
            for e in body["fieldErrors"]
        }
        assert (code, answer["status"]) == (202, "INSUFFICIENT_DATA") and world.worker.events == []
        item = world.store.get_item(f"EVALREQ#{answer['requestId']}", "META")
        assert item is not None and item["comparisonId"] is None
        assert {r["runId"] for r in item["insufficientRuns"]} == set(dict(outcome.runs))
    elif expected == "pass-through":
        assert isinstance(outcome, PassThrough)
        assert code == status and answer["code"] == body["code"]
        assert world.store.snapshot() == before and world.worker.events == []
    else:
        assert isinstance(outcome, Unavailable)
        assert (code, answer["code"]) == (503, "SERVICE_UNAVAILABLE")
        assert world.store.snapshot() == before and world.worker.events == []
