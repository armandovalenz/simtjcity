"""The live evaluation test (task 14.10, Requirements 15.6, 15.7). ENVIRONMENT-DEPENDENT.

This test talks to a deployed Evaluation_API with a live Bedrock model over two completed Zona Río
runs. It carries ``@pytest.mark.live`` and is skipped with the reason
``live environment not configured`` unless ``SIMTJ_LIVE_AGENT_TESTS=1`` and every live variable is
set (see ``conftest.py``). It is never part of CI, never counted as a CI pass, and never run by a
development agent. No result of it exists in this repository.
"""

import os
import time
from typing import Any

import httpx
import pytest

from simtj_evaluation_agent.contracts import load_json, parse_contract
from simtj_evaluation_agent.guard.wording import WINNER_WORDING, all_locales, find_phrases
from simtj_evaluation_agent.limits import (
    EVALUATION_REQUEST_TIMEOUT_SECONDS,
    POLL_INTERVAL_SECONDS,
)
from simtj_evaluation_agent.testing.eval_support import assert_report_follows_comparison

TERMINAL = ("SUCCEEDED", "INSUFFICIENT_DATA", "FAILED")
# comparable, incomparable and mixed outcomes depend on the two live runs; the request variants
# below exercise both locales and two goals, and the assertions follow what the comparison is.
VARIANTS = (("en-US", None), ("es-MX", "reduce_travel_time"), ("en-US", "reduce_total_delay"))


def _get(client: httpx.Client, path: str) -> dict[str, Any]:
    response = client.get(path)
    assert response.status_code == 200, response.status_code
    return load_json(response.content)


@pytest.mark.live
@pytest.mark.parametrize(("locale", "goal"), VARIANTS)
def test_live_evaluation_request(locale: str, goal: str | None) -> None:
    base = os.environ["SIMTJ_LIVE_API_BASE_URL"].rstrip("/")
    token = os.environ["SIMTJ_LIVE_ACCESS_TOKEN"]
    baseline = os.environ["SIMTJ_LIVE_BASELINE_RUN_ID"]
    candidate = os.environ["SIMTJ_LIVE_CANDIDATE_RUN_ID"]
    with httpx.Client(
        base_url=base, headers={"Authorization": f"Bearer {token}"}, timeout=30
    ) as client:
        project_id = _get(client, f"/runs/{baseline}")["projectId"]
        body: dict[str, Any] = {
            "baselineRunId": baseline,
            "comparisonRunIds": [candidate],
            "locale": locale,
        }
        if goal:
            body["goal"] = goal
        started = time.monotonic()
        key = f"live-{int(started * 1000)}-{locale}-{goal or 'none'}".ljust(16, "0")
        response = client.post(
            f"/projects/{project_id}/ai/evaluation-requests",
            json=body,
            headers={"Idempotency-Key": key},
        )
        assert response.status_code in (200, 202), response.status_code
        request_id = load_json(response.content)["requestId"]
        view: dict[str, Any] = {}
        while time.monotonic() - started < EVALUATION_REQUEST_TIMEOUT_SECONDS + 10:
            view = _get(client, f"/projects/{project_id}/ai/evaluation-requests/{request_id}")
            if view["status"] in TERMINAL:
                break
            time.sleep(POLL_INTERVAL_SECONDS)
        latency = time.monotonic() - started
        usage = view.get("usage", {})
        reasons = view.get("failure", {}).get("code") if view["status"] == "FAILED" else None
        print(  # measured values, reported as observed (15.6, A-09)
            f"LIVE [{locale}/{goal}] status={view['status']} end-to-end={latency:.1f}s "
            f"attempts={usage.get('attempts')} inputTokens={usage.get('inputTokens')} "
            f"outputTokens={usage.get('outputTokens')} failure={reasons}"
        )
        assert view["status"] in TERMINAL
        if view["status"] != "SUCCEEDED":
            assert "report" not in view
            return
        report = view["report"]
        comparison = parse_contract(
            "ComparisonResult", _get(client, f"/comparisons/{report['comparisonId']}")
        ).value
        assert_report_follows_comparison(report, comparison)
        if not report["comparable"]:
            assert report["findings"] == []
            texts = [report["narrative"], *report["caveats"], report["recommendation"]]
            assert all(find_phrases(t, all_locales(WINNER_WORDING)) == [] for t in texts)
        assert [
            i
            for i in _get(
                client,
                f"/projects/{project_id}/ai/evaluation-requests"
                f"?comparisonId={report['comparisonId']}",
            )["items"]
            if i["requestId"] == request_id
        ]
