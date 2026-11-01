"""Property 44: Merging a candidate keeps candidates, replaces shared targets (Python; 25.4, 25.6).

The Python twin of the TypeScript Property 43 test
(``src/scenario/candidate-merge.property.test.ts``). For any source and candidate operation
lists drawn under the same rules as Property 43, ``merge_candidate_operations`` returns a list
that:

- equals the reference result: the source operations whose ``operation_target_key`` is absent
  from the candidate keys, in source order, followed by every candidate operation in candidate
  order (25.3);
- contains each operation by identity, unchanged, including its ``opId`` (25.4);
- has pairwise distinct ``operation_target_key`` values (25.6);
- contains a source operation exactly when its key is absent from the candidate keys (25.6).

The design names "the operation strategies from ``tools/gen_parity.py``", but that parity
module does not exist yet (it is built in task 16). So, mirroring how the earlier Python
property tests (for example ``test_string_length_property.py``) build their own local
Hypothesis strategies, this file defines its generators locally. Each operation is a plain
dict in the JSON shape ``merge_candidate_operations`` accepts (wire-name ``type`` and target
fields), matching the TS generator's ``Operation`` objects. Targets are drawn from a shared
pool so source and candidate collide on an ``operation_target_key`` often; each list draws a
unique subset of the pool so its keys are pairwise distinct (RF-02 on its own); every ``opId``
is globally unique so "same object" can be asserted by identity (``is``), which the design
requires ("holds the same model instances that were passed in").
"""

from collections.abc import Callable

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts.operation_target import (
    merge_candidate_operations,
    operation_target_key,
)

type Operation = dict[str, object]
type OperationBuilder = Callable[[str], st.SearchStrategy[Operation]]

_DIRECTIONS = ("ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY")
_STOP_IDS = st.lists(st.sampled_from(("s1", "s2", "s3", "s4")), min_size=2, max_size=4, unique=True)
_DURATION = st.integers(min_value=1, max_value=300)
_HEADWAY = st.integers(min_value=1, max_value=120)


def _reverse_direction(op_id: str) -> st.SearchStrategy[Operation]:
    return st.just({"opId": op_id, "type": "REVERSE_DIRECTION", "edgeId": "e1"})


def _set_edge_direction(edge_id: str) -> OperationBuilder:
    def build(op_id: str) -> st.SearchStrategy[Operation]:
        return st.fixed_dictionaries(
            {
                "opId": st.just(op_id),
                "type": st.just("SET_EDGE_DIRECTION"),
                "edgeId": st.just(edge_id),
                "direction": st.sampled_from(_DIRECTIONS),
            }
        )

    return build


def _set_signal_phase(junction_id: str, phase_id: str) -> OperationBuilder:
    def build(op_id: str) -> st.SearchStrategy[Operation]:
        return st.fixed_dictionaries(
            {
                "opId": st.just(op_id),
                "type": st.just("SET_SIGNAL_PHASE"),
                "junctionId": st.just(junction_id),
                "phaseId": st.just(phase_id),
                "durationSeconds": _DURATION,
            }
        )

    return build


def _upsert_transit_route(op_id: str) -> st.SearchStrategy[Operation]:
    return st.fixed_dictionaries(
        {
            "opId": st.just(op_id),
            "type": st.just("UPSERT_TRANSIT_ROUTE"),
            "routeId": st.just("r1"),
            "mode": st.just("BUS"),
            "stopIds": _STOP_IDS,
            "headwayMinutes": _HEADWAY,
        }
    )


def _remove_transit_route(op_id: str) -> st.SearchStrategy[Operation]:
    return st.just({"opId": op_id, "type": "REMOVE_TRANSIT_ROUTE", "routeId": "r2"})


# One builder per distinct Operation_Target_Key, mirroring the TS TARGET_POOL. Direction
# operations share the `edge` key (e1); the two SET_EDGE_DIRECTION entries use distinct edges.
TARGET_POOL: tuple[OperationBuilder, ...] = (
    _reverse_direction,
    _set_edge_direction("e2"),
    _set_edge_direction("e3"),
    _set_signal_phase("j1", "p0"),
    _set_signal_phase("j1", "p1"),
    _set_signal_phase("j2", "p0"),
    _upsert_transit_route,
    _remove_transit_route,
)


@st.composite
def _operation_list(draw: st.DrawFn, prefix: str) -> list[Operation]:
    """A list drawn from a unique subset of the shared target pool.

    Its Operation_Target_Keys are pairwise distinct (each list passes RF-02 on its own). The
    ``opId``s carry ``prefix`` so they stay globally unique across the two lists, which lets the
    test assert object identity and tell a replaced source operation apart from the candidate
    that replaces it.
    """
    indices = draw(
        st.lists(
            st.integers(min_value=0, max_value=len(TARGET_POOL) - 1),
            max_size=len(TARGET_POOL),
            unique=True,
        )
    )
    return [
        draw(TARGET_POOL[target_index](f"op-{prefix}{position}"))
        for position, target_index in enumerate(indices)
    ]


@given(_operation_list("s"), _operation_list("c"))
def test_merge_keeps_candidate_and_replaces_shared_targets(
    source: list[Operation], candidate: list[Operation]
) -> None:
    """Feature: data-contracts, Property 44: Merging a candidate keeps every candidate operation and replaces only shared targets (Python).

    Validates: Requirements 25.4, 25.6
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    result = merge_candidate_operations(source, candidate)

    candidate_keys = {operation_target_key(op) for op in candidate}

    # 25.3: reference result — kept source operations in source order, followed by every
    # candidate operation in candidate order.
    reference = [op for op in source if operation_target_key(op) not in candidate_keys] + list(
        candidate
    )
    assert len(result) == len(reference)
    # Identity, not value: each element is the very object that was passed in, unchanged (25.4).
    for actual, expected in zip(result, reference, strict=True):
        assert actual is expected

    # 25.4: every candidate operation appears in the result by identity, including its opId.
    for op in candidate:
        assert any(r is op for r in result)
        kept = next(r for r in result if r is op)
        assert kept["opId"] == op["opId"]

    # 25.6: pairwise distinct Operation_Target_Keys in the result.
    result_keys = [operation_target_key(op) for op in result]
    assert len(set(result_keys)) == len(result_keys)

    # 25.6: a source operation is present exactly when its key is absent from the candidate
    # keys; otherwise it is replaced (and so dropped).
    for op in source:
        key_shared = operation_target_key(op) in candidate_keys
        assert any(r is op for r in result) is (not key_shared)
