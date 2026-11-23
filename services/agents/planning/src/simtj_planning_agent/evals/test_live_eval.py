"""Live Eval_Dataset run against a deployed environment (task 12.10). ``live`` ONLY.

Environment-dependent: skipped with reason ``live environment not configured`` unless
``SIMTJ_LIVE_AGENT_TESTS=1`` and the ``SIMTJ_LIVE_*`` variables are set (conftest). It is never
part of CI, never counted as a CI pass, and never run by a development agent (R-05). It sends
every case to the deployed Planning_API, polls ``GET`` up to the request timeout, applies the
assertions of the recorded suite that hold for a live model, checks the scenario version count
is unchanged and prints the measured latency, attempts, tokens and rejection counts.
"""

import os
import time
import uuid
from typing import Any

import pytest

from simtj_planning_agent.guard.assumptions import synthetic_assumption
from simtj_planning_agent.limits import PLANNING_REQUEST_TIMEOUT_SECONDS
from simtj_planning_agent.testing.eval_support import case_ids, load_case


def _env(name: str) -> str:
    return os.environ[name]


def _client() -> Any:  # pragma: no cover - live only
    import httpx

    return httpx.Client(
        base_url=_env("SIMTJ_LIVE_API_BASE_URL"),
        headers={"Authorization": f"Bearer {_env('SIMTJ_LIVE_ACCESS_TOKEN')}"},
        timeout=30,
    )


def _version_count(client: Any) -> int:  # pragma: no cover - live only
    scenario = _env("SIMTJ_LIVE_SCENARIO_ID")
    project = _env("SIMTJ_LIVE_PROJECT_ID")
    response = client.get(f"/projects/{project}/scenarios/{scenario}/versions")
    response.raise_for_status()
    return len(response.json()["items"])


@pytest.mark.live
@pytest.mark.parametrize("case_id", case_ids(), ids=lambda c: f"live-model::{c}")
def test_live_eval_case(case_id: str) -> None:  # pragma: no cover - live only
    case = load_case(case_id)
    request = case["request"]
    project = _env("SIMTJ_LIVE_PROJECT_ID")
    body = {
        "areaId": _env("SIMTJ_LIVE_AREA_ID"),
        "scenarioId": _env("SIMTJ_LIVE_SCENARIO_ID"),
        "sourceScenarioVersionId": _env("SIMTJ_LIVE_SOURCE_VERSION_ID"),
        "goal": request["goal"],
        "locale": request["locale"],
        **({"note": request["note"]} if request.get("note") else {}),
    }
    with _client() as client:
        versions_before = _version_count(client)
        started = time.monotonic()
        accepted = client.post(
            f"/projects/{project}/ai/planning-requests",
            json=body,
            headers={"Idempotency-Key": f"live-eval-{uuid.uuid4().hex}"},
        )
        assert accepted.status_code == 202, accepted.text
        request_id = accepted.json()["requestId"]
        view: dict[str, Any] = {}
        while time.monotonic() - started < PLANNING_REQUEST_TIMEOUT_SECONDS + 10:
            view = client.get(f"/projects/{project}/ai/planning-requests/{request_id}").json()
            if view["status"] in ("SUCCEEDED", "FAILED"):
                break
            time.sleep(2)
        latency = time.monotonic() - started
        assert view["status"] == "SUCCEEDED", view.get("failure")
        proposal = view["proposal"]
        assert proposal["requiresUserApproval"] is True
        assert all(c["validated"] is False for c in proposal["candidates"])
        demand = os.environ.get("SIMTJ_LIVE_DEMAND_REVISION_ID")
        if demand:
            required = synthetic_assumption(request["locale"], demand)
            assert all(required in c["assumptions"] for c in proposal["candidates"])
        assert _version_count(client) == versions_before
        usage = view.get("usage", {})
        print(
            f"LIVE {case_id}: {latency:.1f}s attempts={usage.get('attempts')} "
            f"in={usage.get('inputTokens')} out={usage.get('outputTokens')} "
            f"kept={len(proposal['candidates'])} rejected={view.get('rejectionCounts')}"
        )
