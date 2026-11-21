from hypothesis import assume, given

from simtj_planning_agent.testing.access_model import Case, build, cases, expected
from simtj_planning_agent.testing.api_support import call


@given(cases)
def test_property_2_denied_planning_requests_change_nothing(case: Case) -> None:
    """Feature: ai-planning-agent, Property 2: Denied planning requests change nothing
    Validates: Requirements 15.2, 1.4, 1.11
    """
    assume(expected(case)[0] in (403, 404))
    world, event = build(case)
    table = world.store.snapshot()
    objects = dict(world.artifacts.objects)
    status, _ = call(world, event)
    assert status in (403, 404)
    assert world.store.snapshot() == table  # AIRATE#, IDEMP# and PLANREQ# included
    assert world.artifacts.objects == objects
    assert world.worker.events == []
