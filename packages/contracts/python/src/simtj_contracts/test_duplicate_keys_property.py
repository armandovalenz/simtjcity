"""Property 12: Duplicate keys are rejected at the second occurrence (Python).

RF-01, RF-03, RF-14, RF-19, RF-20. The Python twin of the TypeScript Property 11 test
(``src/duplicate-keys.property.test.ts``).
For any valid document that carries a uniqueness-constrained list, and any index pair
``i < j`` in that list, copying entry ``i``'s key into entry ``j`` makes ``parse_contract``
reject, and the single reason reported is a ``DUPLICATE`` field error at entry ``j``'s JSON
Pointer. "Accept nothing else as the reason" is checked strictly: the failed parse carries
exactly one field error, at the second occurrence's pointer, with code ``DUPLICATE`` and
top-level code ``VALIDATION_ERROR``. The list is edited so the only new defect is the
duplicate: every key component is copied from ``i`` to ``j`` and no other field of ``j``
changes, so no sibling rule (a conflicting Operation_Target_Key, say) can fire first.

The lists the design names, each exercised against a registered Contract through
``parse_contract``:

- ``opId`` across a ``PatchSet``'s operations                 (RF-01, 4.6)
- ``opId`` across one ``PlanningProposal`` candidate's ops    (RF-14/RF-01, 14.5)
- ``candidateId`` across a ``PlanningProposal``               (RF-14, 14.5)
- ``stopIds`` of an ``UPSERT_TRANSIT_ROUTE`` operation        (RF-03, 8.3)
- OD_Key across an ``OdMatrix``, standalone and nested        (RF-19, 24.17, 24.56)
- ``trafficInputs[].edgeId`` across a demand draft            (RF-20, 24.21)

Every base document is built by a Hypothesis strategy that produces a value the Contract
accepts, so each example starts from an accepted document and the duplication is the only
mutation. The operation-list generator is the shared ``operation_list`` strategy from
``tools/gen_parity.py`` (the design's "operation strategies from ``tools/gen_parity.py``");
the Contract wrappers around it, and the OdMatrix and demand-draft generators, are built
locally in the wire shape ``parse_contract`` accepts, mirroring the TS arbitraries. The final
test asserts the paired invariant: every ``OdMatrix`` the generator emits and the Contract
accepts has pairwise-distinct OD_Keys.

Validates: Requirements 24.56, 4.6, 8.3, 24.21
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts.tools.gen_parity import operation_list
from simtj_contracts.validation import parse_contract, to_wire

type Doc = dict[str, Any]

#: The OD_Key components copied together, so duplicating a key adds no other defect.
_OD_KEY_FIELDS = ("originZoneId", "destinationZoneId", "vehicleClass")

#: Vehicle classes the OdMatrixItem Literal accepts, used to vary OD_Keys so a base matrix
#: keeps its keys distinct by construction.
_VEHICLE_CLASSES = (
    "passenger",
    "taxi",
    "motorcycle",
    "delivery",
    "truck",
    "trailer",
    "coach",
    "bicycle",
)


# ---------------------------------------------------------------------------
# Index-pair and duplication helpers (mirror the TS indexPair / duplicateEntryKey)
# ---------------------------------------------------------------------------


@st.composite
def _index_pair(draw: st.DrawFn, length: int) -> tuple[int, int]:
    """An ordered index pair ``(i, j)`` with ``i < j`` in a list of ``length`` items.

    Drawing two indices and sorting them yields every unordered pair; the filter drops the
    ``i == j`` draws. ``length`` must be at least 2.
    """
    a = draw(st.integers(min_value=0, max_value=length - 1))
    b = draw(st.integers(min_value=0, max_value=length - 1).filter(lambda x: x != a))
    return (a, b) if a < b else (b, a)


def _duplicate_entry_key(
    items: Sequence[Mapping[str, Any]], i: int, j: int, keys: Sequence[str]
) -> list[Doc]:
    """A shallow copy of ``items`` whose entry ``j`` carries entry ``i``'s value at every key."""
    source = items[i]
    patched: Doc = dict(items[j])
    for key in keys:
        patched[key] = source[key]
    return [dict(entry) if index != j else patched for index, entry in enumerate(items)]


def _expect_single_duplicate(name: str, document: Any, expected_pointer: str) -> None:
    """Asserts ``document`` is rejected by Contract ``name`` with exactly one ``DUPLICATE``.

    The single field error is at ``expected_pointer`` with code ``DUPLICATE`` under top-level
    code ``VALIDATION_ERROR``.
    """
    result = parse_contract(name, document)
    assert result.ok is False
    assert result.issues is not None
    assert result.issues.code == "VALIDATION_ERROR"
    assert len(result.issues.field_errors) == 1
    field_error = result.issues.field_errors[0]
    assert field_error.path == expected_pointer
    assert field_error.code == "DUPLICATE"


# ---------------------------------------------------------------------------
# Base-document strategies (valid by construction, in the wire shape)
# ---------------------------------------------------------------------------


@st.composite
def _patch_set(draw: st.DrawFn) -> Doc:
    """A valid ``PatchSet`` with at least two operations drawn from the shared target pool."""
    operations = draw(operation_list("ps").filter(lambda ops: len(ops) >= 2))
    return {
        "schemaVersion": "1.0.0",
        "baseNetworkRevisionId": "net-zonario01",
        "operations": operations,
    }


@st.composite
def _patch_set_with_upsert_route(draw: st.DrawFn) -> tuple[Doc, int]:
    """A valid ``PatchSet`` that contains an ``UPSERT_TRANSIT_ROUTE`` op, with its index.

    The shared pool's ``UPSERT_TRANSIT_ROUTE`` builder always gives at least two stops, so the
    returned operation has a ``stopIds`` list to duplicate within.
    """
    operations = draw(
        operation_list("ps").filter(
            lambda ops: any(op["type"] == "UPSERT_TRANSIT_ROUTE" for op in ops)
        )
    )
    op_index = next(i for i, op in enumerate(operations) if op["type"] == "UPSERT_TRANSIT_ROUTE")
    return (
        {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": "net-zonario01",
            "operations": operations,
        },
        op_index,
    )


@st.composite
def _planning_proposal(
    draw: st.DrawFn, *, min_candidates: int = 1, first_candidate_min_ops: int = 0
) -> Doc:
    """A valid ``PlanningProposal``; each candidate's operations are a unique pool subset.

    ``candidateId`` values are distinct by construction (zero-padded index), so RF-14's
    cross-candidate uniqueness holds before the test introduces a duplicate.
    ``first_candidate_min_ops`` forces the first candidate to carry at least that many
    operations, so a caller that duplicates an ``opId`` within a candidate always has a list
    of length >= 2 to work on.
    """
    count = draw(st.integers(min_value=min_candidates, max_value=4))
    candidates: list[Doc] = []
    for index in range(count):
        op_strategy = operation_list(f"c{index}")
        if index == 0 and first_candidate_min_ops > 0:
            op_strategy = op_strategy.filter(lambda ops: len(ops) >= first_candidate_min_ops)
        operations = draw(op_strategy)
        candidates.append(
            {
                "candidateId": f"cand-{index:03d}",
                "operations": operations,
                "rationale": "A concise rationale that satisfies the minimum length bound.",
                "assumptions": ["Peak-hour demand is unchanged."],
                "validated": draw(st.booleans()),
            }
        )
    return {
        "schemaVersion": "1.0.0",
        "proposalId": "prop-zonario01",
        "projectId": "prj-tijuana",
        "sourceScenarioVersionId": "v000001",
        "baseNetworkRevisionId": "net-zonario01",
        "goal": "reduce_travel_time",
        "candidates": candidates,
        "requiresUserApproval": True,
        "correlationId": "11111111-2222-3333-4444-555555555555",
        "createdAt": "2026-01-02T03:04:05.000Z",
    }


@st.composite
def _od_matrix(draw: st.DrawFn, *, min_cells: int = 1) -> list[Doc]:
    """A valid ``OdMatrix`` whose cells have pairwise-distinct OD_Keys by construction.

    Each cell takes a distinct ``vehicleClass`` from a prefix of ``_VEHICLE_CLASSES`` and a
    fixed origin/destination pair, so the OD_Key ``(origin, destination, vehicleClass)`` is
    unique per cell without any extra bookkeeping.
    """
    count = draw(st.integers(min_value=min_cells, max_value=len(_VEHICLE_CLASSES)))
    return [
        {
            "originZoneId": "zone-centro",
            "destinationZoneId": "zone-otay",
            "vehicleClass": _VEHICLE_CLASSES[index],
            "vehiclesPerHour": draw(st.integers(min_value=0, max_value=10000)),
        }
        for index in range(count)
    ]


@st.composite
def _traffic_inputs(draw: st.DrawFn, *, min_inputs: int = 1) -> list[Doc]:
    """A ``trafficInputs`` list with pairwise-distinct ``edgeId`` values by construction."""
    count = draw(st.integers(min_value=min_inputs, max_value=6))
    return [
        {
            "edgeId": f"gw-{index:03d}",
            "zoneId": "zone-otay",
            "direction": draw(st.sampled_from(("SOURCE", "SINK", "BOTH"))),
        }
        for index in range(count)
    ]


# A valid TimeProfile that stays fixed across these cases: the duplication, not the profile,
# is the mutation under test.
_TIME_PROFILE: Doc = {
    "timeWindow": {"startSeconds": 0, "endSeconds": 3600},
    "sliceSeconds": 3600,
    "sliceShares": [1],
}


@st.composite
def _create_demand_build_request(draw: st.DrawFn) -> Doc:
    """A valid ``CreateDemandBuildRequest`` (the unversioned demand draft)."""
    return {
        "zoneSetRevisionId": "zones-0001",
        "trafficInputs": draw(_traffic_inputs()),
        "odMatrix": draw(_od_matrix()),
        "timeProfile": _TIME_PROFILE,
        "seed": draw(st.integers(min_value=0, max_value=2147483647)),
    }


@st.composite
def _demand_request(draw: st.DrawFn) -> Doc:
    """A valid ``DemandRequest`` (the versioned demand draft with ids and correlation)."""
    return {
        "schemaVersion": "1.0.0",
        "zoneSetRevisionId": "zones-0001",
        "trafficInputs": draw(_traffic_inputs()),
        "odMatrix": draw(_od_matrix()),
        "timeProfile": _TIME_PROFILE,
        "seed": draw(st.integers(min_value=0, max_value=2147483647)),
        "projectId": "prj-0001",
        "networkRevisionId": "net-0001",
        "correlationId": "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b",
    }


# ---------------------------------------------------------------------------
# The property, one list-shape per test (mirrors the TS twin's sections)
# ---------------------------------------------------------------------------


@given(data=st.data())
def test_patch_set_duplicate_op_id(data: st.DataObject) -> None:
    """Feature: data-contracts, Property 12: Duplicate opId in a PatchSet is rejected at the second occurrence (Python).

    Validates: Requirements 4.6
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    patch_set = data.draw(_patch_set())
    operations = patch_set["operations"]
    i, j = data.draw(_index_pair(len(operations)))
    document = {**patch_set, "operations": _duplicate_entry_key(operations, i, j, ("opId",))}
    _expect_single_duplicate("PatchSet", document, f"/operations/{j}/opId")


@given(data=st.data())
def test_patch_set_duplicate_stop_id(data: st.DataObject) -> None:
    """Feature: data-contracts, Property 12: Duplicate stopId in an UPSERT_TRANSIT_ROUTE is rejected at the second occurrence (Python).

    Validates: Requirements 8.3
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    patch_set, op_index = data.draw(_patch_set_with_upsert_route())
    operations = patch_set["operations"]
    stop_ids = operations[op_index]["stopIds"]
    i, j = data.draw(_index_pair(len(stop_ids)))
    next_stops = list(stop_ids)
    next_stops[j] = stop_ids[i]
    new_operations = [
        {**op, "stopIds": next_stops} if index == op_index else dict(op)
        for index, op in enumerate(operations)
    ]
    document = {**patch_set, "operations": new_operations}
    _expect_single_duplicate("PatchSet", document, f"/operations/{op_index}/stopIds/{j}")


@given(data=st.data())
def test_planning_proposal_duplicate_candidate_op_id(data: st.DataObject) -> None:
    """Feature: data-contracts, Property 12: Duplicate opId within a PlanningProposal candidate is rejected at the second occurrence (Python).

    Validates: Requirements 4.6
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    proposal = data.draw(_planning_proposal(first_candidate_min_ops=2))
    candidates = proposal["candidates"]
    # The first candidate is forced to carry at least two operations, so it is the one whose
    # opId can be duplicated; any other candidate with >= 2 ops is an equally valid choice.
    eligible = [index for index, cand in enumerate(candidates) if len(cand["operations"]) >= 2]
    c = data.draw(st.sampled_from(eligible))
    operations = candidates[c]["operations"]
    i, j = data.draw(_index_pair(len(operations)))
    new_candidates = [
        {**cand, "operations": _duplicate_entry_key(operations, i, j, ("opId",))}
        if index == c
        else dict(cand)
        for index, cand in enumerate(candidates)
    ]
    document = {**proposal, "candidates": new_candidates}
    _expect_single_duplicate(
        "PlanningProposal", document, f"/candidates/{c}/operations/{j}/opId"
    )


@given(data=st.data())
def test_planning_proposal_duplicate_candidate_id(data: st.DataObject) -> None:
    """Feature: data-contracts, Property 12: Duplicate candidateId in a PlanningProposal is rejected at the second occurrence (Python).

    Validates: Requirements 4.6
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    proposal = data.draw(_planning_proposal(min_candidates=2))
    candidates = proposal["candidates"]
    i, j = data.draw(_index_pair(len(candidates)))
    new_candidates = _duplicate_entry_key(candidates, i, j, ("candidateId",))
    document = {**proposal, "candidates": new_candidates}
    _expect_single_duplicate("PlanningProposal", document, f"/candidates/{j}/candidateId")


@given(data=st.data())
def test_standalone_od_matrix_duplicate_key(data: st.DataObject) -> None:
    """Feature: data-contracts, Property 12: Duplicate OD_Key in a standalone OdMatrix is rejected at the second occurrence (Python).

    Validates: Requirements 24.56
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    cells = data.draw(_od_matrix(min_cells=2))
    i, j = data.draw(_index_pair(len(cells)))
    document = _duplicate_entry_key(cells, i, j, _OD_KEY_FIELDS)
    _expect_single_duplicate("OdMatrix", document, f"/{j}")


@given(data=st.data())
def test_nested_od_matrix_duplicate_key(data: st.DataObject) -> None:
    """Feature: data-contracts, Property 12: Duplicate OD_Key in a nested odMatrix is rejected at the second occurrence (Python).

    Validates: Requirements 24.56
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    name = data.draw(st.sampled_from(("CreateDemandBuildRequest", "DemandRequest")))
    draft = data.draw(
        _create_demand_build_request() if name == "CreateDemandBuildRequest" else _demand_request()
    )
    cells = data.draw(_od_matrix(min_cells=2))
    i, j = data.draw(_index_pair(len(cells)))
    document = {**draft, "odMatrix": _duplicate_entry_key(cells, i, j, _OD_KEY_FIELDS)}
    _expect_single_duplicate(name, document, f"/odMatrix/{j}")


@given(data=st.data())
def test_demand_draft_duplicate_traffic_input_edge(data: st.DataObject) -> None:
    """Feature: data-contracts, Property 12: Duplicate trafficInputs edgeId in a demand draft is rejected at the second occurrence (Python).

    Validates: Requirements 24.21
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    name = data.draw(st.sampled_from(("CreateDemandBuildRequest", "DemandRequest")))
    draft = data.draw(
        _create_demand_build_request() if name == "CreateDemandBuildRequest" else _demand_request()
    )
    inputs = data.draw(_traffic_inputs(min_inputs=2))
    i, j = data.draw(_index_pair(len(inputs)))
    document = {**draft, "trafficInputs": _duplicate_entry_key(inputs, i, j, ("edgeId",))}
    _expect_single_duplicate(name, document, f"/trafficInputs/{j}")


@given(cells=_od_matrix(min_cells=1))
def test_accepted_od_matrix_has_distinct_keys(cells: list[Doc]) -> None:
    """Feature: data-contracts, Property 12: Every accepted OdMatrix has pairwise-distinct OD_Keys (Python).

    Validates: Requirements 24.56
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    result = parse_contract("OdMatrix", cells)
    assert result.ok is True
    assert result.value is not None
    # OdMatrix is a RootModel; to_wire gives the plain wire dicts the OD_Key is read from.
    wire_cells = to_wire(result.value)
    keys = ["\x00".join(str(cell[field]) for field in _OD_KEY_FIELDS) for cell in wire_cells]
    assert len(set(keys)) == len(keys)
