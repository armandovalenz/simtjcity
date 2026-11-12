"""End-to-end loop builder for Properties 12 and 28 (test support, not exported).

API on FAKES -> worker -> in-process runtime with a SYNTHETIC scripted model -> real tools on the
Fixture_Api FAKE -> guard -> persistence -> API GET. No recording is needed and no network call
is made.
"""

from typing import Any

from simtj_planning_agent.guard.wording import CausalWordingList
from simtj_planning_agent.testing.api_support import (
    SCENARIO_ADMIN,
    SUB,
    body,
    call,
    get_event,
    post_event,
    seeded_world,
)
from simtj_planning_agent.testing.fakes import FakeIndexLoader
from simtj_planning_agent.testing.fixture_api import FixtureApi
from simtj_planning_agent.testing.runtime_support import InProcessRuntime
from simtj_planning_agent.testing.scripted_model import ScriptedModel, text_turn, tool_turn
from simtj_planning_agent.testing.worker_support import good_candidate, model_output
from simtj_planning_agent.worker.handler import WorkerDeps, handle

DEMAND = "demand-fixture-zona-rio-v1"


def run_loop(
    *,
    token: str,
    tools: list[str],
    locale: str = "en-US",
    note: str | None = None,
    headers: dict[str, str] | None = None,
    rationale: str | None = None,
) -> dict[str, Any]:
    """Admit, work and read one request; returns everything a property needs to inspect."""
    world = seeded_world()
    api = FixtureApi()
    api.add_caller(token, SUB, SCENARIO_ADMIN)
    candidate = good_candidate(locale, DEMAND, "reduce_travel_time")
    if rationale is not None:
        candidate["rationale"] = rationale
    turns = [tool_turn(name, f"tu-{i}") for i, name in enumerate(tools)]
    turns.append(text_turn(model_output([candidate])))
    runtime = InProcessRuntime(api, lambda _n: ScriptedModel(list(turns)), "synthetic-scripted")
    overrides: dict[str, Any] = {"locale": locale}
    if note is not None:
        overrides["note"] = note
    event = post_event(body(**overrides), headers=headers)
    event["headers"]["authorization"] = f"Bearer {token}"
    status, accepted = call(world, event)
    assert status == 202, accepted
    (worker_event,) = world.worker.events
    deps = WorkerDeps(
        store=world.store,
        artifacts=world.artifacts,
        runtime=runtime,
        index_loader=FakeIndexLoader.zona_rio(),
        wording=CausalWordingList.load(),
        clock=world.clock,
        ids=world.ids,
    )
    handle(worker_event, deps)
    status, view = call(world, get_event(accepted["requestId"]))
    item = world.store.get(f"PLANREQ#{accepted['requestId']}", "META")
    return {
        "world": world,
        "api": api,
        "runtime": runtime,
        "accepted": accepted,
        "view": view,
        "status": status,
        "item": item,
    }
