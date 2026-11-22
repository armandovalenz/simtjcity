"""Builders shared by the Output_Guard tests (test support, not exported).

``TEST_WORDING`` is a TEST DOUBLE, not the Causal_Wording_List: the cross-language fixture
(gap A-14) is not published yet, so tests use a copy of the phrases in the requirements glossary
and ``apps/web/src/shared/i18n/banned-wording.ts``. The test that compares the packaged list
with the fixture fails by design until A-14 lands.
"""

import copy
import json
from typing import Any

from simtj_contracts import NetworkIdIndex, parse_contract

from simtj_planning_agent.guard.assumptions import synthetic_assumption
from simtj_planning_agent.guard.guard import GuardContext
from simtj_planning_agent.guard.wording import CausalWordingList

# TEST DOUBLE: phrases copied from the glossary / web banned-wording.ts.
TEST_WORDING = CausalWordingList.from_mapping(
    {
        "en-US": [
            "will reduce",
            "will improve",
            "will increase",
            "will cut",
            "causes",
            "caused by",
            "predicts",
            "guarantees",
            "proves",
        ],
        "es-MX": [
            "reducirá",
            "mejorará",
            "aumentará",
            "causa",
            "provocado por",
            "predice",
            "garantiza",
            "demuestra",
        ],
    }
)

NET = "net-test"
DEMAND = "demand-d1"
SAFE_RATIONALE = "Consider giving this approach more room at the main crossing."
SAFE_RISK = "Side streets may queue longer at busy times."


def make_index(
    edges: list[str] | None = None,
    signals: dict[str, list[str]] | None = None,
    stops: list[str] | None = None,
    routes: list[str] | None = None,
    network_revision_id: str = NET,
) -> NetworkIdIndex:
    edges = edges if edges is not None else ["e1", "e2", "e3"]
    signals = signals if signals is not None else {"j1": ["phase-0", "phase-1"]}
    doc = {
        "schemaVersion": "1.0.0",
        "networkRevisionId": network_revision_id,
        "edgeIds": edges,
        "junctionIds": sorted({*signals, "j9"}),
        "signalizedJunctionIds": [
            {"junctionId": j, "phaseIds": phases} for j, phases in signals.items()
        ],
        "transitStopIds": stops if stops is not None else ["s1", "s2"],
        "transitRouteIds": routes if routes is not None else ["osm-route-1"],
    }
    result = parse_contract("NetworkIdIndex", doc)
    assert result.ok, result.issues
    return result.value  # type: ignore[return-value]


def make_ctx(**overrides: Any) -> GuardContext:
    values: dict[str, Any] = {
        "proposal_id": "prop-p1",
        "project_id": "prj-demo",
        "source_scenario_version_id": "v000001",
        "base_network_revision_id": NET,
        "demand_revision_id": DEMAND,
        "goal": "reduce_travel_time",
        "locale": "en-US",
        "correlation_id": "11111111-2222-4333-8444-555555555555",
        "created_at": "2026-11-01T10:00:00Z",
        "note": None,
    }
    values.update(overrides)
    return GuardContext(**values)


def make_candidate(
    ctx: GuardContext | None = None,
    *,
    candidate_id: str = "cand-a",
    operations: list[dict[str, Any]] | None = None,
    **overrides: Any,
) -> dict[str, Any]:
    """A candidate that passes every check against ``make_index()`` and ``make_ctx()``."""
    ctx = ctx or make_ctx()
    from simtj_contracts import GOAL_METRIC

    candidate: dict[str, Any] = {
        "candidateId": candidate_id,
        "operations": operations
        if operations is not None
        else [{"opId": f"op-{candidate_id}", "type": "REVERSE_DIRECTION", "edgeId": "e1"}],
        "rationale": SAFE_RATIONALE,
        "assumptions": [synthetic_assumption(ctx.locale, ctx.demand_revision_id)],
        "risks": [SAFE_RISK],
        "expectedDirection": {"metric": GOAL_METRIC[ctx.goal], "direction": "DECREASE"},
        "validated": False,
    }
    candidate.update(overrides)
    return candidate


def make_output(candidates: list[dict[str, Any]], **top: Any) -> dict[str, Any]:
    """A model output document. Context fields are junk on purpose: the guard overlays them."""
    doc: dict[str, Any] = {
        "schemaVersion": "9.9.9",
        "proposalId": "prop-model-chose-this",
        "projectId": "prj-other",
        "sourceScenarioVersionId": "v000099",
        "baseNetworkRevisionId": "net-other",
        "goal": "increase_throughput",
        "locale": "es-MX",
        "correlationId": "ffffffff-ffff-4fff-8fff-ffffffffffff",
        "createdAt": "1999-01-01T00:00:00Z",
        "candidates": copy.deepcopy(candidates),
        "requiresUserApproval": True,
    }
    doc.update(top)
    return doc


def to_raw(doc: dict[str, Any]) -> str:
    return json.dumps(doc)
