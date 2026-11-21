"""Feature: ai-evaluation-agent, Property 32: The Evaluation_Request item stays under 16 KB.
Validates: Requirements 7.8
"""

from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import D02_METRICS, MAX_MESSAGE_LENGTH
from simtj_evaluation_agent.guard.guard import GUARD_REASONS
from simtj_evaluation_agent.items import evaluation_request_item, item_size_bytes
from simtj_evaluation_agent.limits import (
    EVALUATION_REQUEST_ITEM_MAX_BYTES,
    MAX_GUARD_REASONS_RECORDED,
)
from simtj_evaluation_agent.testing.generators import CORRELATION_ID, CREATED_AT

# Longest ID the contract patterns allow: prefix plus 48 characters.
_ID_SUFFIX = st.text(
    alphabet="abcdefghijklmnopqrstuvwxyz0123456789-", min_size=48, max_size=48
).map(lambda s: "k" + s[1:])
_MAX_INSUFFICIENT_RUNS = 21  # the design's worst case
# Four UTF-8 bytes per character at the contract limit is the worst case for the message.
_WIDE = st.text(
    alphabet="\U0001f600\u00e9a", min_size=MAX_MESSAGE_LENGTH, max_size=MAX_MESSAGE_LENGTH
)


@st.composite
def _insufficient_run(draw: st.DrawFn) -> dict[str, Any]:
    entry: dict[str, Any] = {"runId": "run-" + draw(_ID_SUFFIX)}
    reason = draw(
        st.sampled_from(
            ("RUN_NOT_SUCCEEDED", "MANIFEST_MISSING", "MANIFEST_INVALID", "METRIC_MISSING")
        )
    )
    entry["reason"] = reason
    if reason == "RUN_NOT_SUCCEEDED":
        entry["status"] = draw(st.sampled_from(("FAILED", "CANCELLED")))
    if reason == "METRIC_MISSING":
        entry["metric"] = draw(st.sampled_from(D02_METRICS))
    return entry


@st.composite
def worst_case_items(draw: st.DrawFn) -> dict[str, Any]:
    runs = tuple(draw(st.lists(_insufficient_run(), max_size=_MAX_INSUFFICIENT_RUNS)))
    item = evaluation_request_item(
        request_id="req-" + draw(_ID_SUFFIX),
        project_id="prj-" + draw(_ID_SUFFIX),
        comparison_id="cmp-" + draw(_ID_SUFFIX),
        goal=draw(st.sampled_from((None, "reduce_travel_time"))),
        locale="es-MX",
        status="QUEUED",
        created_at=CREATED_AT,
        created_by=draw(st.text(min_size=36, max_size=36)),
        correlation_id=CORRELATION_ID,
        evaluation_key="a" * 64,
        insufficient_runs=runs or None,
    )
    reasons = draw(st.lists(st.sampled_from(GUARD_REASONS), max_size=MAX_GUARD_REASONS_RECORDED))
    item.update(
        status="FAILED",
        startedAt=CREATED_AT,
        finishedAt=CREATED_AT,
        attempt=2,
        failureCategory="OUTPUT_REJECTED",
        guardRejectReasons=reasons,
        failure={
            "code": "INTERNAL_ERROR",
            "message": draw(_WIDE),
            "correlationId": CORRELATION_ID,
            "retryable": False,
        },
        reportId="rep-" + draw(_ID_SUFFIX),
        resultS3Key="projects/" + "p" * 52 + "/ai/evaluations/" + "r" * 52 + "/report.json",
        resultChecksum="sha256:" + "f" * 64,
        modelId="m" * 128,
        promptVersion="p" * 128,
        toolSetVersion="t" * 128,
        usage={
            "attempts": 2,
            "inputTokens": 2**53 - 1,
            "outputTokens": 2**53 - 1,
            "agentLatencyMs": 2**53 - 1,
        },
    )
    return item


@given(worst_case_items())
def test_property_32_request_item_stays_under_16_kb(item: dict[str, Any]) -> None:
    assert item_size_bytes(item) <= EVALUATION_REQUEST_ITEM_MAX_BYTES
    forbidden = {"narrative", "prompt", "accessToken", "rawOutput", "report"}
    assert forbidden.isdisjoint(item)
