from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import check_patch_set_references, to_wire
from simtj_contracts.canonical_json import canonical_json

from simtj_planning_agent.guard.guard import guard_output
from simtj_planning_agent.testing.guard_support import (
    NET,
    TEST_WORDING,
    make_candidate,
    make_ctx,
    make_index,
    make_output,
    to_raw,
)
from simtj_planning_agent.tools.ledger import ToolLedger

_EDGES = ["e1", "e2", "e3", "-e4", "e5#0"]
_SIGNALS = {"j1": ["phase-0", "phase-1"], "j2": ["phase-0"]}
_STOPS = ["s1", "s2", "s3"]
_ROUTES = ["osm-route-1", "osm-route-2"]
INDEX = make_index(edges=_EDGES, signals=_SIGNALS, stops=_STOPS, routes=_ROUTES)


def _maybe(draw: st.DrawFn, known: list[str], tag: str) -> str:
    return (
        draw(st.sampled_from(known))
        if draw(st.booleans())
        else f"{tag}{draw(st.integers(100, 999))}x"
    )


@st.composite
def _operation(draw: st.DrawFn, n: int) -> dict[str, Any]:
    op_id = f"op-{n}"
    kind = draw(st.sampled_from(["rev", "dir", "sig", "up", "rm"]))
    if kind == "rev":
        return {"opId": op_id, "type": "REVERSE_DIRECTION", "edgeId": _maybe(draw, _EDGES, "ghost")}
    if kind == "dir":
        return {
            "opId": op_id,
            "type": "SET_EDGE_DIRECTION",
            "edgeId": _maybe(draw, _EDGES, "ghost"),
            "direction": draw(st.sampled_from(["ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY"])),
        }
    if kind == "sig":
        junction = draw(st.sampled_from(["j1", "j2", "jghostx"]))
        phases = _SIGNALS.get(junction, ["phase-0"])
        phase = draw(st.sampled_from([*phases, "phase-ghostx"]))
        return {
            "opId": op_id,
            "type": "SET_SIGNAL_PHASE",
            "junctionId": junction,
            "phaseId": phase,
            "durationSeconds": draw(st.integers(1, 300)),
        }
    if kind == "up":
        stops = [_maybe(draw, _STOPS, "stopghost") for _ in range(draw(st.integers(2, 3)))]
        stops = [f"{s}-{i}" if stops.count(s) > 1 else s for i, s in enumerate(stops)]
        return {
            "opId": op_id,
            "type": "UPSERT_TRANSIT_ROUTE",
            "routeId": "osm-route-new",
            "mode": "BUS",
            "stopIds": stops,
            "headwayMinutes": draw(st.integers(1, 120)),
        }
    return {
        "opId": op_id,
        "type": "REMOVE_TRANSIT_ROUTE",
        "routeId": _maybe(draw, _ROUTES, "route"),
    }


@st.composite
def _candidates(draw: st.DrawFn) -> list[list[dict[str, Any]]]:
    out = []
    counter = 0
    for _ in range(draw(st.integers(1, 3))):
        ops = []
        for _ in range(draw(st.integers(0, 4))):
            ops.append(draw(_operation(counter)))
            counter += 1
        out.append(ops)
    return out


@given(_candidates())
def test_property_19_references_resolve_or_the_candidate_is_removed(
    op_lists: list[list[dict[str, Any]]],
) -> None:
    """Feature: ai-planning-agent, Property 19: References resolve or the candidate is removed, and kept operations are unchanged

    Validates: Requirements 4.1, 4.2, 4.3, 16.5
    """
    ctx = make_ctx()
    candidates = [
        make_candidate(ctx, candidate_id=f"cand-{i}", operations=ops)
        for i, ops in enumerate(op_lists)
    ]
    # operations that only fail the schema (for example a shared target) are not this property
    result = guard_output(to_raw(make_output(candidates)), ctx, INDEX, ToolLedger(), TEST_WORDING)

    errors_by_candidate = [
        check_patch_set_references(
            {"schemaVersion": "1.0.0", "baseNetworkRevisionId": NET, "operations": c["operations"]},
            INDEX,
        )
        for c in candidates
    ]
    schema_removed = {r.candidate_index for r in result.rejections if r.reason == "SCHEMA"}
    kept_ids = (
        [] if result.proposal is None else [c.candidate_id for c in result.proposal.candidates]
    )
    for i, errors in enumerate(errors_by_candidate):
        if i in schema_removed:
            continue
        if errors:
            reasons = [r for r in result.rejections if r.candidate_index == i]
            assert [r.reason for r in reasons] == ["UNKNOWN_REFERENCE"]
            expected: list[str] = []
            for e in errors:
                if e.unresolved_id not in expected:
                    expected.append(e.unresolved_id)  # type: ignore[arg-type]
            assert reasons[0].detail == tuple(expected[:10])
            assert reasons[0].unresolved_count == len(errors)
            assert f"cand-{i}" not in kept_ids
        else:
            assert f"cand-{i}" in kept_ids
    if result.proposal is not None:
        wire = to_wire(result.proposal)
        by_id = {c["candidateId"]: c for c in candidates}
        for stored in wire["candidates"]:
            original = by_id[stored["candidateId"]]
            assert [canonical_json(o) for o in stored["operations"]] == [
                canonical_json(o) for o in original["operations"]
            ]
