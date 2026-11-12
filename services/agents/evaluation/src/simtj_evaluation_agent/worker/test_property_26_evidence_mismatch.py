"""Feature: ai-evaluation-agent, Property 26: Manifests that disagree with the comparison fail the
request.
Validates: Requirements 8.10
"""

from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.testing.harness import WorkerWorld

# (field, mutation). Each result still satisfies the ResultManifest contract, so the failure is
# the consistency check (8.10), not the Insufficient_Data_Check.
MUTATIONS: dict[str, Any] = {
    "scenarioVersionId": lambda v: "v999999" if v != "v999999" else "v999998",
    "networkRevisionId": lambda v: v + "x",
    "demandRevisionId": lambda v: v + "x",
    "seed": lambda v: v + 1,
    "durationSeconds": lambda v: v + 1,
    "sumoVersion": lambda v: v + ".1",
}


@given(
    run_index=st.integers(min_value=0, max_value=1),
    field=st.sampled_from(sorted(MUTATIONS)),
)
def test_property_26_manifest_disagreeing_with_the_comparison_fails_the_request(
    run_index: int, field: str
) -> None:
    world = WorkerWorld()
    run_id = world.case["comparison"]["provenance"][run_index]["runId"]
    manifest = world.case["runs"][run_id]["manifest"]
    manifest[field] = MUTATIONS[field](manifest[field])
    request_id = world.queue()
    world.run(request_id)
    item = world.item(request_id)
    assert item["status"] == "FAILED"
    assert item["failureCategory"] == "EVIDENCE_MISMATCH"
    assert (item["failure"]["code"], item["failure"]["retryable"]) == ("INTERNAL_ERROR", False)
    assert world.runtime.calls == []  # not retried, not invoked (EA-14)
    assert world.artifacts.writes == []


def test_property_26_an_unmodified_fixture_is_consistent() -> None:
    world = WorkerWorld()
    request_id = world.queue()
    world.runtime._script.append(world.ok_response())
    world.run(request_id)
    assert world.item(request_id)["status"] == "SUCCEEDED"
