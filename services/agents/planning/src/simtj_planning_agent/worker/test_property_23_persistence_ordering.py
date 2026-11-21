import hashlib

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.contract_refs import PLANNING_GOALS
from simtj_planning_agent.testing.api_support import call, get_event
from simtj_planning_agent.testing.fakes import set_project_deleting
from simtj_planning_agent.testing.worker_support import (
    admitted,
    good_candidate,
    model_output,
    response,
    run_worker,
    stored,
)

DEMAND = "demand-fixture-zona-rio-v1"
FAULTS = ("none", "s3_write", "transaction", "concurrent_failed", "project_deleting")


@given(
    fault=st.sampled_from(FAULTS),
    locale=st.sampled_from(["en-US", "es-MX"]),
    goal=st.sampled_from(PLANNING_GOALS),
    kept=st.integers(1, 5),
    rejected=st.integers(0, 2),
    wait=st.integers(0, 250),
)
def test_property_23_artifact_first_pointer_second_and_stranded_artifacts_stay_hidden(
    fault: str, locale: str, goal: str, kept: int, rejected: int, wait: int
) -> None:
    """Feature: ai-planning-agent, Property 23: Artifact first, pointer second, and stranded artifacts stay hidden
    Validates: Requirements 10.1, 10.2, 10.3, 5.2
    """
    rejected = min(rejected, 5 - kept)  # a proposal holds at most five candidates
    candidates = [
        good_candidate(locale, DEMAND, goal, candidate_id=f"cand-k{n}") for n in range(kept)
    ]
    for n in range(rejected):
        bad = good_candidate(locale, DEMAND, goal, candidate_id=f"cand-r{n}")
        bad["validated"] = True
        candidates.append(bad)
    world, event = admitted([response(model_output(candidates))], locale=locale, goal=goal)
    world.api.clock.advance(wait)
    request_id = event["requestId"]
    before_counts = world.api.counts()
    store = world.api.store

    def _inject(_: int) -> None:
        item = store.get(f"PLANREQ#{request_id}", "META")
        assert item is not None
        if fault == "s3_write":
            world.api.artifacts.fail_put.add(
                f"projects/{item['projectId']}/ai/{request_id}/result.json"
            )
        elif fault == "transaction":
            store.fail_next_write = True  # the next write is the success transaction
        elif fault == "concurrent_failed":
            # A GET past 300 s won the race and persisted FAILED with its envelope (PA-11).
            world.api.clock.advance(301)
            status, view = call(world.api, get_event(request_id))
            assert (status, view["status"]) == (200, "FAILED")
            world.api.clock.advance(-301)
        elif fault == "project_deleting":
            set_project_deleting(store)

    world.runtime.on_call = _inject
    run_worker(world, event)
    item = stored(world, request_id)
    pointers = store.items_with_prefix("PROPOSAL#")
    objects = world.api.artifacts.objects
    assert len(world.api.artifacts.write_log) == len(set(world.api.artifacts.write_log))
    if item["status"] == "SUCCEEDED":
        raw = objects[item["resultS3Key"]]
        assert item["resultChecksum"] == "sha256:" + hashlib.sha256(raw).hexdigest()
        (pointer,) = pointers
        assert pointer["resultS3Key"] == item["resultS3Key"]
        assert pointer["resultChecksum"] == item["resultChecksum"]
        assert pointer["ProjectItemsPK"] == item["ProjectItemsPK"]
        assert fault == "none"
        status, view = call(world.api, get_event(request_id))
        assert status == 200 and len(view["proposal"]["candidates"]) == kept
    else:
        assert pointers == []
        status, out = call(world.api, get_event(request_id))
        assert "proposal" not in out  # a stranded object is never returned
        assert status in (200, 404)
    if fault == "project_deleting":
        assert pointers == [] and objects == {}
    assert world.api.counts() == before_counts  # no SCENARIO#/VERSION# or interventions.json
