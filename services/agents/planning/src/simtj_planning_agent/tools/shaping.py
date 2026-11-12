"""Pure shaping of tool data (design "Planning_Tools"; Requirement 2).

Every function maps already-fetched, already-parsed data to the JSON-serializable dict a
Planning_Tool returns. No I/O, no clock. Edge IDs follow the ED-1 twin rule: SUMO emits a
two-way street as ``X`` and ``-X``, and only ``X`` is exposed, so every ID the model can see
is one an editor operation may target.

Judgement calls (see the task report): edges that do not allow vehicles are not offered,
because a planning proposal on a footpath is meaningless and they would waste the 500-edge
budget; junctions list signalized ones first.
"""

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any, Final

from simtj_contracts import Run, RunMetrics

from simtj_planning_agent.contract_refs import D02_METRICS
from simtj_planning_agent.limits import (
    MAX_NETWORK_EDGES,
    MAX_NETWORK_JUNCTIONS,
    MAX_SIGNAL_JUNCTIONS,
    MAX_TRANSIT_ROUTES,
)
from simtj_planning_agent.tools.roads import Roads

type ToolPayload = dict[str, Any]

LABEL_SYNTHETIC_DEMAND: Final = "SYNTHETIC_DEMAND"
LABEL_SIMULATED: Final = "SIMULATED"
NO_VERIFIED_RUN: Final[ToolPayload] = {"available": False, "reason": "NO_VERIFIED_RUN"}


def canonical_edge_id(edge_id: str, edges: Mapping[str, object]) -> str:
    """ED-1: an edge ``-X`` whose twin ``X`` exists maps to ``X``; any other edge to itself."""
    if edge_id.startswith("-") and edge_id[1:] in edges:
        return edge_id[1:]
    return edge_id


def _edge_map(roads: Roads) -> dict[str, object]:
    return {e.id: e for e in roads.edges}


def network_summary(roads: Roads) -> ToolPayload:
    """Canonical edges and junctions, bounded to 500 and 300 (2.4).

    Edges: ``inStudyArea`` first, then ``edgeId``. A canonical edge whose twin exists is
    ``TWO_WAY``, any other is ``ONE_WAY_FORWARD``. Junctions: signalized first, then ID.
    """
    edges = _edge_map(roads)
    canonical = [
        e
        for e in roads.edges
        if canonical_edge_id(e.id, edges) == e.id and e.properties.allows_vehicles
    ]
    canonical.sort(key=lambda e: (not e.properties.in_study_area, e.id))
    shaped_edges: list[dict[str, Any]] = []
    for e in canonical:
        p = e.properties
        item: dict[str, Any] = {
            "edgeId": e.id,
            "fromJunctionId": p.from_junction_id,
            "toJunctionId": p.to_junction_id,
            "baseDirection": "TWO_WAY" if f"-{e.id}" in edges else "ONE_WAY_FORWARD",
            "laneCount": p.lane_count,
            "speedMps": p.speed_mps,
            "allowsBus": p.allows_bus,
            "inStudyArea": p.in_study_area,
        }
        if p.name is not None:
            item["name"] = p.name
        shaped_edges.append(item)
    junctions = sorted(roads.junctions, key=lambda j: (not j.properties.signalized, j.id))
    shaped_junctions = [
        {"junctionId": j.id, "signalized": j.properties.signalized} for j in junctions
    ]
    truncated = (
        len(shaped_edges) > MAX_NETWORK_EDGES or len(shaped_junctions) > MAX_NETWORK_JUNCTIONS
    )
    return {
        "networkRevisionId": roads.network_revision_id,
        "edges": shaped_edges[:MAX_NETWORK_EDGES],
        "junctions": shaped_junctions[:MAX_NETWORK_JUNCTIONS],
        "truncated": truncated,
    }


def signal_programs(roads: Roads) -> ToolPayload:
    """Signalized junctions with their phase durations, at most 100, sorted by ID (2.5)."""
    programs = [
        {
            "junctionId": j.id,
            "phases": [
                {"phaseId": ph.phase_id, "durationSeconds": ph.duration_seconds}
                for ph in (j.properties.signal_phases or [])
            ],
        }
        for j in sorted(roads.junctions, key=lambda j: j.id)
        if j.properties.signalized
    ]
    return {
        "networkRevisionId": roads.network_revision_id,
        "signals": programs[:MAX_SIGNAL_JUNCTIONS],
        "truncated": len(programs) > MAX_SIGNAL_JUNCTIONS,
    }


def transit_routes(roads: Roads) -> ToolPayload:
    """At most 50 routes sorted by ID, with the stops of the listed routes (2.6, PA-22)."""
    edges = _edge_map(roads)
    routes = sorted(roads.transit_routes, key=lambda r: r.route_id)
    listed = routes[:MAX_TRANSIT_ROUTES]
    shaped_routes = []
    for r in listed:
        item: dict[str, Any] = {
            "routeId": r.route_id,
            "stopIds": list(r.stop_ids),
            "headwayMinutes": r.headway_minutes,
        }
        if r.name is not None:
            item["name"] = r.name
        shaped_routes.append(item)
    wanted = {sid for r in listed for sid in r.stop_ids}
    stops = [
        {"stopId": s.id, "edgeId": canonical_edge_id(s.properties.edge_id, edges)}
        for s in sorted(roads.stops, key=lambda s: s.id)
        if s.id in wanted
    ]
    return {
        "networkRevisionId": roads.network_revision_id,
        "routes": shaped_routes,
        "stops": stops,
        "truncated": len(routes) > MAX_TRANSIT_ROUTES,
    }


def _finished_key(run: Run) -> tuple[datetime, str]:
    # The Run contract has no finishedAt; updatedAt of a SUCCEEDED run is its last write.
    return (datetime.fromisoformat(run.updated_at), run.run_id)


def select_verified_run(runs: Sequence[Run], source_version_id: str) -> Run | None:
    """Newest ``SUCCEEDED`` run of ``source_version_id`` (by update time, then ``runId``).

    A run reaches ``SUCCEEDED`` only after the run finalizer validated its manifest, and the
    run-read route checks the manifest checksum again, so this is a Verified_Run (2.7).
    """
    candidates = [
        r for r in runs if r.status == "SUCCEEDED" and r.scenario_version_id == source_version_id
    ]
    return max(candidates, key=_finished_key, default=None)


def baseline_metrics(run: Run | None, metrics: RunMetrics | None) -> ToolPayload:
    """The D-02 values of a Verified_Run, or exactly ``NO_VERIFIED_RUN`` (2.7, 2.8).

    ``metrics`` is ``None`` when the results could not be read or verified (a ``409`` from
    the results route counts as not verified).
    """
    if run is None or metrics is None or metrics.run_id != run.run_id:
        return dict(NO_VERIFIED_RUN)
    wire = metrics.model_dump(by_alias=True)
    return {
        "available": True,
        "runId": run.run_id,
        "metrics": {name: wire[name] for name in D02_METRICS},
        "labels": [LABEL_SYNTHETIC_DEMAND, LABEL_SIMULATED],
    }
