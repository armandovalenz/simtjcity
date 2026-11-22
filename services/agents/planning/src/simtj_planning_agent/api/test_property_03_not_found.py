from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.testing.access_model import Case, build, cases, expected
from simtj_planning_agent.testing.api_support import (
    World,
    body,
    call,
    get_event,
    post_event,
    seeded_world,
)
from simtj_planning_agent.testing.fakes import seed_scenario

CAUSES = (
    "access",  # a Property 1 combination that yields 404
    "missing_area",
    "missing_scenario",
    "version_not_in_scenario",
    "missing_request",
    "request_of_other_project",
)


def _reference() -> dict[str, Any]:
    """The answer for a projectId that does not exist."""
    status, out = call(World(), post_event(project_id="prj-does-not-exist"))
    assert status == 404
    return out


def _cause_event(cause: str) -> tuple[World, dict[str, Any]]:
    world = seeded_world()
    if cause == "missing_area":
        return world, post_event(body(areaId="area-missing"))
    if cause == "missing_scenario":
        return world, post_event(body(scenarioId="scn-missing"))
    if cause == "version_not_in_scenario":
        seed_scenario(world.store, scenario_id="scn-empty")
        return world, post_event(body(scenarioId="scn-empty"))
    if cause == "missing_request":
        return world, get_event("req-missing")
    status, out = call(world, post_event())
    assert status == 202
    return world, get_event(out["requestId"], project_id="prj-other-project")


@given(cause=st.sampled_from(CAUSES), case=cases)
def test_property_3_a_hidden_project_is_indistinguishable_from_a_missing_one(
    cause: str, case: Case
) -> None:
    """Feature: ai-planning-agent, Property 3: A hidden project is indistinguishable from a missing one
    Validates: Requirements 15.3, 1.4, 5.7
    """
    if cause == "access":
        if expected(case)[0] != 404:
            return
        world, event = build(case)
    else:
        world, event = _cause_event(cause)
    status, out = call(world, event)
    reference = _reference()
    assert status == 404
    assert set(out) == set(reference)
    for name in ("code", "message", "retryable"):
        assert out[name] == reference[name]
