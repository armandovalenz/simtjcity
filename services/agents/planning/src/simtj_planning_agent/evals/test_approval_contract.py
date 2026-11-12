"""Approval contract test (task 12.11) against the Python STUB of REQ-GEOSPATIAL-PERSISTENCE-23.

The proposal comes from the Recorded_Model pipeline (MODEL MODE: RECORDED, not a live model);
the merge is ``simtj_contracts.merge_candidate_operations``; mechanical validation is the REAL
TypeScript ``validatePatchSet`` over the Zona Río fixture. The expected merged list is written
by hand in ``evals/approval_contract_cases.json``, so the test does not compare the merge with
itself. Requirements 4.5, 4.6, 5.4, 5.5, 5.6, 5.10, 15.7, 16.1 to 16.4, 16.6.
"""

from typing import Any

import pytest
from simtj_contracts import load_json

from simtj_planning_agent.testing.approval_stub import ApprovalStub, engine_validator
from simtj_planning_agent.testing.eval_support import EVALS_DIR, EvalRun, load_case, load_recording
from simtj_planning_agent.testing.fakes import PROJECT_ID, SCENARIO_ID, VERSION_ID
from simtj_planning_agent.testing.fixture_api import ZONA_RIO
from simtj_planning_agent.testing.worker_support import (
    admitted,
    good_candidate,
    model_output,
    response,
    run_worker,
)

CASES = load_json((EVALS_DIR / "approval_contract_cases.json").read_bytes())
INDEX = load_json((ZONA_RIO / "reference/network-id-index.json").read_bytes())
ROADS = load_json((ZONA_RIO / "reference/roads.geojson").read_bytes())
SUB = "aaaaaaaa-0000-4000-8000-000000000001"
VALIDATOR = engine_validator(INDEX, ROADS)


def _approved_world(source_ops: list[dict[str, Any]] | None = None) -> tuple[ApprovalStub, str]:
    run = EvalRun(load_case("reduce-travel-time-en-us"), load_recording("reduce-travel-time-en-us"))
    status, view, _ = run.run()
    assert status == 200 and view["status"] == "SUCCEEDED"
    (pointer,) = run.world.store.items_with_prefix("PROPOSAL#")
    stub = ApprovalStub(
        store=run.world.store,
        artifacts=run.world.artifacts,
        validator=VALIDATOR,
        source_operations={(SCENARIO_ID, VERSION_ID): source_ops or []},
        heads={SCENARIO_ID: VERSION_ID},
    )
    return stub, pointer["proposalId"]


def _approve(stub: ApprovalStub, proposal_id: str, **overrides: Any) -> tuple[int, dict[str, Any]]:
    args: dict[str, Any] = {
        "project_id": PROJECT_ID,
        "proposal_id": proposal_id,
        "candidate_id": "cand-a",
        "role": "simtj-scenario-admin",
        "sub": SUB,
        "is_member": True,
        "project_exists": True,
        "idempotency_key": "approve-key-000001",
        "body": {"expectedHeadVersionId": VERSION_ID},
    }
    args.update(overrides)
    return stub.approve(**args)


@pytest.mark.parametrize(
    "case", CASES["roleCases"], ids=lambda c: f"{c['role']}-{'member' if c['member'] else 'non'}"
)
def test_roles_and_membership_follow_the_permission_matrix(case: dict[str, Any]) -> None:
    stub, proposal_id = _approved_world()
    status, out = _approve(stub, proposal_id, role=case["role"], is_member=case["member"])
    assert status == case["status"]
    if status == 201:
        (version,) = stub.versions
        assert version["parentVersionId"] == VERSION_ID  # the proposal sourceScenarioVersionId
        assert version["createdBy"]["kind"] == "AI_APPROVED"
        assert version["createdBy"]["proposalId"] == proposal_id
    else:
        assert out["code"] == case["code"] and stub.versions == []


def test_merge_replaces_the_same_target_and_keeps_the_rest_in_order() -> None:
    merge = CASES["mergeCase"]
    stub, proposal_id = _approved_world(merge["sourceOperations"])
    status, _ = _approve(stub, proposal_id)
    assert status == 201
    assert stub.validated == [merge["expectedMergedOperations"]]  # hand-written list
    assert stub.versions[0]["operations"] == merge["expectedMergedOperations"]
    assert stub.versions[0]["operationCount"] == 2


def test_an_invalid_merged_set_is_rejected_by_the_real_validator() -> None:
    """The guard keeps a twin-side reversal (the ID resolves); the mechanical gate rejects it."""
    twin = good_candidate("en-US", "demand-fixture-zona-rio-v1", "reduce_travel_time")
    twin["operations"] = [{"opId": "op-t1", "type": "REVERSE_DIRECTION", "edgeId": "-1018404816"}]
    world, event = admitted([response(model_output([twin]))])
    run_worker(world, event)  # the Zona Río index holds "-1018404816", so the guard keeps it
    (pointer,) = world.api.store.items_with_prefix("PROPOSAL#")
    stub = ApprovalStub(
        store=world.api.store,
        artifacts=world.api.artifacts,
        validator=VALIDATOR,
        source_operations={},
        heads={SCENARIO_ID: VERSION_ID},
    )
    status, out = _approve(stub, pointer["proposalId"])
    assert (status, out["code"]) == (400, "VALIDATION_ERROR")
    assert "INVALID_OPERATION_TARGET" in out["issues"]
    assert stub.versions == []


def test_a_stale_head_is_a_version_conflict() -> None:
    stub, proposal_id = _approved_world()
    status, out = _approve(stub, proposal_id, body={"expectedHeadVersionId": "v000009"})
    assert (status, out["code"]) == (409, "VERSION_CONFLICT") and stub.versions == []


def test_a_repeated_key_creates_at_most_one_version() -> None:
    stub, proposal_id = _approved_world()
    first = _approve(stub, proposal_id)
    again = _approve(stub, proposal_id)
    assert first == again and first[0] == 201
    assert len(stub.versions) == 1


@pytest.mark.parametrize("field", ["patchSet", "operations", "parentVersionId"])
def test_a_body_that_names_operations_is_rejected(field: str) -> None:
    stub, proposal_id = _approved_world()
    body = {"expectedHeadVersionId": VERSION_ID, field: []}
    status, out = _approve(stub, proposal_id, body=body)
    assert (status, out["code"]) == (400, "VALIDATION_ERROR") and stub.versions == []


def test_unknown_candidate_and_other_project_share_one_404() -> None:
    stub, proposal_id = _approved_world()
    assert _approve(stub, proposal_id, candidate_id="cand-zz") == (404, {"code": "NOT_FOUND"})
    other = _approve(stub, proposal_id, project_id="prj-someone-else", idempotency_key="k-2" * 6)
    assert other == (404, {"code": "NOT_FOUND"})
    assert stub.versions == []


def test_missing_idempotency_key_is_rejected() -> None:
    stub, proposal_id = _approved_world()
    status, _ = _approve(stub, proposal_id, idempotency_key=None)
    assert status == 400 and stub.versions == []
