"""Feature: ai-evaluation-agent, Property 30: Artifact first, claim second, and stranded artifacts
stay hidden.
Validates: Requirements 7.2, 7.3, 7.4, 7.7

Also asserts the ``reportId`` part of Property 6 (Requirements 7.1, 7.7): two requests that share
one Evaluation_Key end up pointing at one report, and the artifact is never overwritten.
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import ID_PATTERNS  # noqa: F401 - documents the ID shape
from simtj_evaluation_agent.ports import StoreUnavailable
from simtj_evaluation_agent.testing.harness import TOKEN, WorkerWorld

FAULTS = (
    "none",
    "race-key-claimed",  # another worker claims the key between the key check and the claim
    "project-deleting",  # the Project item gains deleting = true before the transaction
    "request-no-longer-running",  # the request was failed by a GET after 300 s (EA-15)
    "artifact-put-fails",
    "transaction-unavailable",
)


def _artifact_keys(world: WorkerWorld) -> set[str]:
    return set(world.artifacts.objects)


@given(fault=st.sampled_from(FAULTS), goal=st.sampled_from((None, "reduce_travel_time")))
def test_property_30_artifact_first_claim_second_and_stranded_artifacts_stay_hidden(
    fault: str, goal: str | None
) -> None:
    world = WorkerWorld()
    first = world.queue(goal=goal)
    second = world.queue(goal=goal)
    order: list[str] = []
    real_put = world.artifacts.put_if_absent

    def put(key: str, body: bytes) -> None:
        order.append("artifact")
        real_put(key, body)

    world.artifacts.put_if_absent = put  # type: ignore[method-assign]
    transact_seen: list[bool] = []

    def before_transaction() -> None:
        # 7.2: by the time the claim is attempted the artifact already exists.
        order.append("claim")
        transact_seen.append(bool(world.artifacts.objects) or fault == "artifact-put-fails")
        if fault == "project-deleting":
            world.store.set_deleting(world.project_id)
        elif fault == "request-no-longer-running":
            world.store.update_item(f"EVALREQ#{first}", "META", {"status": "FAILED"})

    world.store.before["transact_write"] = before_transaction
    if fault == "artifact-put-fails":
        world.artifacts.fail_put[
            f"projects/{world.project_id}/ai/evaluations/rep-k0000000000000000000000001/report.json"
        ] = StoreUnavailable("put")
    if fault == "transaction-unavailable":
        world.store.fail_next["transact_write"] = 1
    world.runtime._script.append(world.ok_response(goal=goal))
    if fault == "race-key-claimed":
        # The second request completes between the first one's key check and its claim.
        world.runtime._script.append(world.ok_response(goal=goal))
        original_invoke = world.runtime.invoke
        ran = {"done": False}

        def invoke(*args, **kwargs):  # type: ignore[no-untyped-def]
            if not ran["done"]:
                ran["done"] = True
                world.store.before.pop("transact_write", None)
                world.run(second)
                world.store.before["transact_write"] = before_transaction
            return original_invoke(*args, **kwargs)

        world.runtime.invoke = invoke  # type: ignore[method-assign]

    world.run(first)
    if fault != "race-key-claimed":
        # Sequential case: the second request finds the claimed key (EA-6) or its own fault.
        world.store.before.pop("transact_write", None)
        world.runtime._script.append(world.ok_response(goal=goal))
        world.run(second)

    items = {r: world.item(r) for r in (first, second)}
    deletes = world.artifacts.deletes
    # Artifact first, claim second (7.2, 7.3).
    assert order.index("artifact") < order.index("claim") if fault != "artifact-put-fails" else True
    assert all(transact_seen)
    # A SUCCEEDED request references an existing object, and every key claim names a SUCCEEDED one.
    for item in items.values():
        if item["status"] == "SUCCEEDED":
            assert item["resultS3Key"] in world.artifacts.objects
    # Only the writing worker deletes, only its own key, only after a project-check cancellation.
    if fault == "project-deleting":
        # Every worker whose claim the project check cancelled removes exactly what it wrote:
        # nothing it wrote remains, and no request was moved to SUCCEEDED (7.10).
        assert sorted(deletes) == sorted(world.artifacts.writes)
        assert world.artifacts.objects == {}
        assert all(i["status"] == "RUNNING" for i in items.values())
    else:
        assert deletes == []
    # One report per Evaluation_Key (7.7): the SUCCEEDED requests point at the same report.
    reports = {i["reportId"] for i in items.values() if i["status"] == "SUCCEEDED"}
    assert len(reports) <= 1
    # Stranded artifacts are hidden: GET never returns content for a request that did not
    # succeed, and an unreferenced object is never reachable through any request.
    referenced = {i["resultS3Key"] for i in items.values() if i["status"] == "SUCCEEDED"}
    for request_id, item in items.items():
        import simtj_evaluation_agent.testing.harness as harness

        api = harness.ApiWorld()
        api.store = world.store
        api.artifacts = world.artifacts
        api.clock = world.clock
        status, view = api.get(request_id, project_id=world.project_id)
        if item["status"] != "SUCCEEDED" and status == 200:
            assert "report" not in view
        if item["status"] == "SUCCEEDED":
            assert status == 200 and view["report"]["reportId"] in {
                i["reportId"] for i in items.values() if i["status"] == "SUCCEEDED"
            }
    assert (_artifact_keys(world) - referenced) <= set(world.artifacts.writes)
    assert len(world.artifacts.writes) == len(set(world.artifacts.writes))  # never overwritten
    _ = TOKEN
