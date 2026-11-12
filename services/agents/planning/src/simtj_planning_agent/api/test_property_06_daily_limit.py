from datetime import UTC, datetime, timedelta

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.api.rate_limit import utc_date
from simtj_planning_agent.testing.api_support import (
    ADMIN,
    OTHER_SUB,
    SCENARIO_ADMIN,
    SUB,
    World,
    call,
    post_event,
)
from simtj_planning_agent.testing.fakes import (
    PROJECT_ID,
    seed_area,
    seed_member,
    seed_project,
    seed_scenario,
    seed_version,
)

SECOND_PROJECT = "prj-second-project"
START = datetime(2026, 11, 1, 23, 50, 0, tzinfo=UTC)  # ten minutes before a UTC day boundary

steps = st.tuples(
    st.sampled_from([SUB, OTHER_SUB]),
    st.sampled_from([PROJECT_ID, SECOND_PROJECT]),
    st.sampled_from([ADMIN, SCENARIO_ADMIN]),
    st.integers(0, 600),  # seconds to advance before the request
)


def _world(limit: int) -> World:
    world = World()
    world.clock.set(START)
    world.limits.value = limit
    for project in (PROJECT_ID, SECOND_PROJECT):
        seed_project(world.store, project)
        seed_area(world.store, project)
        seed_scenario(world.store, project)
        for sub in (SUB, OTHER_SUB):
            seed_member(world.store, sub, project)
    seed_version(world.store)
    return world


@given(
    limit=st.one_of(st.integers(1, 4), st.integers(1, 500)),
    sequence=st.lists(steps, max_size=15),
)
def test_property_6_the_daily_limit_is_per_subject_and_per_utc_day(
    limit: int, sequence: list[tuple[str, str, str, int]]
) -> None:
    """Feature: ai-planning-agent, Property 6: The daily limit is per subject and per UTC day
    Validates: Requirements 9.1, 9.2, 9.5
    """
    world = _world(limit)
    used: dict[tuple[str, str], int] = {}
    admitted = 0
    for n, (sub, project, role, wait) in enumerate(sequence):
        world.clock.advance(wait)
        day = utc_date(world.clock.now())
        before_requests = len(world.store.items_with_prefix("PLANREQ#"))
        before_events = len(world.worker.events)
        status, out = call(
            world, post_event(role=role, sub=sub, project_id=project, key=f"limit-key-{n:010d}")
        )
        if used.get((sub, day), 0) < limit:
            assert status == 202, out
            used[(sub, day)] = used.get((sub, day), 0) + 1
            admitted += 1
        else:
            assert (status, out["code"]) == (429, "RATE_LIMITED")
            assert len(world.store.items_with_prefix("PLANREQ#")) == before_requests
            assert len(world.worker.events) == before_events
    counters = {
        (c["PK"], c["SK"]): c["requestCount"] for c in world.store.items_with_prefix("AIRATE#")
    }
    assert counters == {(f"AIRATE#{s}", f"DAY#{d}"): c for (s, d), c in used.items()}
    assert admitted == sum(used.values())
    assert START + timedelta(0) <= world.clock.now()
