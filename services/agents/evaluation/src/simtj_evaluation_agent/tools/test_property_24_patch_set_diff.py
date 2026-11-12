"""Feature: ai-evaluation-agent, Property 24: The patch set diff is the candidate minus the
baseline.

Validates: Requirements 8.5
"""

from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import canonical_json
from simtj_evaluation_agent.limits import MAX_DIFF_OPERATIONS_PER_CANDIDATE
from simtj_evaluation_agent.tools.shaping import patch_set_diff

_KINDS = ("REVERSE_DIRECTION", "SET_EDGE_DIRECTION", "SET_SIGNAL_PHASE", "UPSERT_TRANSIT_ROUTE")


def make_operation(op_id: int, kind: str, variant: int = 0) -> dict[str, Any]:
    op: dict[str, Any] = {"opId": f"op-k{op_id}", "type": kind}
    if kind == "REVERSE_DIRECTION":
        op.update(edgeId=f"e-{op_id}", expectedEdgeRevision="sha256:" + "0" * 64)
    elif kind == "SET_EDGE_DIRECTION":
        op.update(edgeId=f"e-{op_id}", direction="ONE_WAY_FORWARD")
    elif kind == "SET_SIGNAL_PHASE":
        op.update(junctionId=f"j-{op_id}", phaseId="p-0", durationSeconds=30 + variant)
    else:
        op.update(
            routeId=f"r-{op_id}", name="R", mode="BUS", stopIds=["s-a", "s-b"], headwayMinutes=10
        )
    return op


def patch_set(operations: list[dict[str, Any]]) -> dict[str, Any]:
    return {"schemaVersion": "1.0.0", "baseNetworkRevisionId": "net-kz", "operations": operations}


@given(
    st.lists(st.sampled_from(_KINDS), max_size=450),
    st.lists(st.integers(0, 2), max_size=450),
    st.randoms(use_true_random=False),
)
def test_property_24_patch_set_diff_is_candidate_minus_baseline(
    kinds: list[str], roles: list[int], rng: Any
) -> None:
    # role 0: only in the candidate, 1: shared by both, 2: only in the baseline.
    count = min(len(kinds), len(roles))
    ops = [make_operation(i, kinds[i]) for i in range(count)]
    baseline = [op for op, role in zip(ops, roles, strict=False) if role in (1, 2)]
    candidate = [op for op, role in zip(ops, roles, strict=False) if role in (0, 1)]
    rng.shuffle(candidate)
    rng.shuffle(baseline)
    in_baseline = {canonical_json(op) for op in baseline}
    expected = [op for op in candidate if canonical_json(op) not in in_baseline]
    diff = patch_set_diff(patch_set(baseline), patch_set(candidate))
    kept = expected[:MAX_DIFF_OPERATIONS_PER_CANDIDATE]
    assert [o["opId"] for o in diff["operations"]] == [o["opId"] for o in kept]
    assert diff["truncated"] is (len(expected) > MAX_DIFF_OPERATIONS_PER_CANDIDATE)
    for entry, op in zip(diff["operations"], kept, strict=True):
        targets = {k: v for k, v in entry.items() if k in ("edgeId", "junctionId", "routeId")}
        assert set(entry) == {"opId", "type", *targets} and len(targets) == 1
        assert entry["type"] == op["type"]
        assert targets == {k: op[k] for k in targets}
    # An identical pair has no differing operation.
    same = patch_set_diff(patch_set(candidate), patch_set(candidate))
    assert same == {"operations": [], "truncated": False}
