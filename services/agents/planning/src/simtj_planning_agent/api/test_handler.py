"""Unit tests for the Planning_API against FAKES (task 8.13).

Requirements 1.4, 1.5, 1.6, 5.2, 6.6, 9.4, 14.2, 15.5. No AWS call is made.
"""

import time

import pytest
from simtj_contracts import parse_contract

from simtj_planning_agent.ports import Cond, ConditionFailed, Update
from simtj_planning_agent.testing.api_support import (
    ADMIN,
    IDEM_KEY,
    SCENARIO_RUNNER,
    SUB,
    TOKEN,
    body,
    call,
    get_event,
    post_event,
    proposal_for,
    seeded_world,
    store_succeeded,
)
from simtj_planning_agent.testing.fakes import (
    PROJECT_ID,
    SCENARIO_ID,
    seed_scenario,
    seed_version,
    set_project_deleting,
)


def _admitted(world) -> str:  # type: ignore[no-untyped-def]
    status, out = call(world, post_event())
    assert status == 202, out
    return str(out["requestId"])


def test_202_body_and_stored_queued_item() -> None:
    world = seeded_world()
    before = world.counts()
    status, out = call(world, post_event(body(locale="es-MX", note="Prioriza el transporte.")))
    assert status == 202
    assert out == {
        "requestId": "req-" + "1".zfill(26),
        "status": "QUEUED",
        "correlationId": "00000000-0000-4000-8000-000000000001",
    }
    assert parse_contract("PlanningRequestAccepted", out).ok
    item = world.store.get("PLANREQ#req-" + "1".zfill(26) + "", "META")
    assert item is not None
    assert item["status"] == "QUEUED" and item["locale"] == "es-MX"
    assert item["scenarioId"] == SCENARIO_ID
    assert item["ProjectItemsPK"] == f"PROJECTITEMS#{PROJECT_ID}"
    assert item["baseNetworkRevisionId"] == "net-fixture-zona-rio-v1"
    assert item["demandRevisionId"] == "demand-fixture-zona-rio-v1"
    assert "note" not in item and TOKEN not in str(item)  # A-07
    assert world.worker.events == [
        {
            "requestId": "req-" + "1".zfill(26),
            "projectId": PROJECT_ID,
            "accessToken": TOKEN,
            "note": "Prioriza el transporte.",
        }
    ]
    assert world.counts() == before  # 5.2


def test_source_request_id_goes_to_the_worker_event_but_not_the_stored_item() -> None:
    world = seeded_world()
    status, _ = call(world, post_event(body(sourceRequestId="req-01source")))
    assert status == 202
    assert world.worker.events[0]["sourceRequestId"] == "req-01source"
    item = world.store.get("PLANREQ#req-" + "1".zfill(26), "META")
    assert item is not None and "sourceRequestId" not in item


def test_scenario_of_another_area_is_400_at_scenario_id() -> None:
    world = seeded_world()
    seed_scenario(world.store, scenario_id="scn-other", area_id="area-other")
    seed_version(world.store, scenario_id="scn-other")
    status, out = call(world, post_event(body(scenarioId="scn-other")))
    assert status == 400 and out["code"] == "VALIDATION_ERROR"
    assert [e["path"] for e in out["fieldErrors"]] == ["/scenarioId"]
    assert world.worker.events == []


def test_version_only_in_another_scenario_is_404() -> None:
    world = seeded_world()
    seed_scenario(world.store, scenario_id="scn-b")
    seed_version(world.store, scenario_id="scn-b", version_id="v000007")
    status, out = call(world, post_event(body(sourceScenarioVersionId="v000007")))
    assert (status, out["code"]) == (404, "NOT_FOUND")


def test_deleting_project_is_404_before_admission() -> None:
    world = seeded_world(deleting=True)
    snapshot = world.store.snapshot()
    status, out = call(world, post_event())
    assert (status, out["code"]) == (404, "NOT_FOUND")
    assert world.store.snapshot() == snapshot and world.worker.events == []


def test_project_flipping_to_deleting_during_transaction_is_404() -> None:
    world = seeded_world()
    world.store.before_transact = lambda store: set_project_deleting(store)
    status, out = call(world, post_event())
    assert (status, out["code"]) == (404, "NOT_FOUND")
    assert world.store.items_with_prefix("PLANREQ#") == []
    assert world.store.items_with_prefix("AIRATE#") == []
    assert world.store.items_with_prefix("IDEMP#") == []
    assert world.worker.events == []


def test_limits_failure_is_503_with_no_write() -> None:
    world = seeded_world()
    world.limits.value = None
    snapshot = world.store.snapshot()
    status, out = call(world, post_event())
    assert (status, out["code"], out["retryable"]) == (503, "SERVICE_UNAVAILABLE", True)
    assert world.store.snapshot() == snapshot


def test_scenario_runner_with_planted_admin_is_403() -> None:
    world = seeded_world()
    event = post_event(
        body(role=ADMIN),
        role=SCENARIO_RUNNER,
        headers={"x-simtj-role": ADMIN, "cognito:groups": ADMIN},
        query={"role": ADMIN},
    )
    status, out = call(world, event)
    assert (status, out["code"]) == (403, "FORBIDDEN")
    assert world.store.items_with_prefix("PLANREQ#") == []


@pytest.mark.parametrize(
    ("key", "code"),
    [(None, "REQUIRED"), ("short", "INVALID_FORMAT"), ("x" * 129, "INVALID_FORMAT")],
)
def test_missing_or_bad_idempotency_key_is_400(key: str | None, code: str) -> None:
    world = seeded_world()
    status, out = call(world, post_event(key=key))
    assert (status, out["code"]) == (400, "VALIDATION_ERROR")
    assert out["fieldErrors"] == [
        {
            "path": "/headers/idempotency-key",
            "code": code,
            "message": out["fieldErrors"][0]["message"],
        }
    ]


def test_oversized_body_is_413() -> None:
    from simtj_planning_agent.contract_refs import MAX_REQUEST_BODY_BYTES

    world = seeded_world()
    status, out = call(world, post_event(body(note="x" * (MAX_REQUEST_BODY_BYTES + 1))))
    assert (status, out["code"]) == (413, "PAYLOAD_TOO_LARGE")


def test_corrupt_planning_request_item_is_500() -> None:
    world = seeded_world()
    world.store.raw_put({"PK": "PLANREQ#req-bad", "SK": "META", "projectId": PROJECT_ID})
    status, out = call(world, get_event("req-bad"))
    assert (status, out["code"]) == (500, "INTERNAL_ERROR")
    assert set(out) == {"code", "message", "retryable", "correlationId"}


def test_worker_invoke_failure_returns_202_then_failed() -> None:
    world = seeded_world()
    world.worker.fail = True
    status, out = call(world, post_event())
    assert status == 202
    status, view = call(world, get_event(out["requestId"]))
    assert status == 200 and view["status"] == "FAILED"
    assert view["failure"]["code"] == "SERVICE_UNAVAILABLE"
    assert "proposal" not in view


def test_get_past_300s_persists_failed_and_late_worker_cannot_succeed() -> None:
    world = seeded_world()
    request_id = _admitted(world)
    world.clock.advance(301)
    status, view = call(world, get_event(request_id))
    assert (status, view["status"], view["failure"]["code"]) == (
        200,
        "FAILED",
        "SERVICE_UNAVAILABLE",
    )
    assert world.store.get(f"PLANREQ#{request_id}", "META")["status"] == "FAILED"  # type: ignore[index]
    late = Update(
        key={"PK": f"PLANREQ#{request_id}", "SK": "META"},
        set={"status": "SUCCEEDED"},
        condition=Cond("attr_eq", "status", "RUNNING"),
    )
    with pytest.raises(ConditionFailed):
        world.store.update(late)


def test_succeeded_get_returns_the_verified_proposal_and_counts_are_unchanged() -> None:
    world = seeded_world()
    before = world.counts()
    request_id = _admitted(world)
    store_succeeded(world, request_id, proposal_for(request_id, world))
    status, view = call(world, get_event(request_id))
    assert status == 200 and view["status"] == "SUCCEEDED"
    assert view["proposal"]["candidates"][0]["validated"] is False
    assert view["proposal"]["requiresUserApproval"] is True
    assert parse_contract("PlanningRequestView", view).ok
    assert world.counts() == before


def test_request_of_another_project_is_the_shared_404() -> None:
    world = seeded_world()
    request_id = _admitted(world)
    status, out = call(world, get_event(request_id, project_id="prj-other"))
    assert (status, out["code"]) == (404, "NOT_FOUND")


def test_get_by_another_member_is_allowed() -> None:
    """Any requester holding proposal.request in the project reads any request (5.9)."""
    from simtj_planning_agent.testing.api_support import OTHER_SUB
    from simtj_planning_agent.testing.fakes import seed_member

    world = seeded_world()
    request_id = _admitted(world)
    seed_member(world.store, OTHER_SUB)
    status, view = call(world, get_event(request_id, sub=OTHER_SUB))
    assert status == 200 and view["requestId"] == request_id


def test_replay_returns_first_body_and_counts_once() -> None:
    world = seeded_world()
    first = call(world, post_event())
    again = call(world, post_event())
    assert first == again
    counter = world.store.items_with_prefix("AIRATE#")
    assert [c["requestCount"] for c in counter] == [1]
    assert len(world.worker.events) == 1
    conflict = call(world, post_event(body(goal="reduce_stops")))
    assert (conflict[0], conflict[1]["code"]) == (409, "IDEMPOTENCY_CONFLICT")
    assert IDEM_KEY and SUB


def test_admission_latency_against_fakes_is_recorded_not_asserted() -> None:
    """p95 of 50 admissions against the FAKES (recorded for the PR; not the 1.6 target)."""
    world = seeded_world()
    world.limits.value = 1000
    samples = []
    for n in range(50):
        started = time.perf_counter()
        status, _ = call(world, post_event(key=f"latency-key-{n:08d}"))
        samples.append(time.perf_counter() - started)
        assert status == 202
    samples.sort()
    p95_ms = samples[int(0.95 * len(samples)) - 1] * 1000
    print(f"FAKE admission p95 over 50: {p95_ms:.2f} ms (in-memory fakes, not a cloud number)")
    assert p95_ms >= 0
