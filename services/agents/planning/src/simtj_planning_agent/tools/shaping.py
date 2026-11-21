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
from dataclasses import dataclass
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
# Bump on any change to what the shaping or cap functions return; it is part of toolSetVersion.
SHAPING_VERSION: Final = "shaping@2"  # 2: ED-1 twins paired by endpoints (scenario engine)


@dataclass(frozen=True, slots=True)
class EdgeTwin:
    """Twin-pair facts of one edge (ED-1), as ``buildNetworkContext`` computes them."""

    canonical_edge_id: str
    twin_edge_id: str | None
    base_direction: str  # TWO_WAY for a pair, ONE_WAY_FORWARD for a lone edge


def _leading_dashes(edge_id: str) -> int:
    return len(edge_id) - len(edge_id.lstrip("-"))


def _code_unit_key(text: str) -> bytes:
    return text.encode("utf-16-be", errors="surrogatepass")


def pair_twins(ends: Mapping[str, tuple[str, str]]) -> dict[str, EdgeTwin]:
    """Pair edge ``E`` (a to b) with ``-E`` (b to a), exactly as the TypeScript scenario engine.

    ``ends`` maps an edge ID to ``(fromJunctionId, toJunctionId)``. Edges with fewer leading
    dashes pair first, so ``X`` and ``-X`` pair before ``-X`` and ``--X`` could. A ``-X`` that
    runs the same way as ``X`` is not its twin. The ID without the dash is canonical (ED-1).
    """
    ordered = sorted(ends, key=lambda i: (_leading_dashes(i), _code_unit_key(i)))
    twin_of: dict[str, str] = {}
    for edge_id in ordered:
        candidate = f"-{edge_id}"
        if edge_id in twin_of or candidate not in ends or candidate in twin_of:
            continue
        if ends[candidate] == (ends[edge_id][1], ends[edge_id][0]):
            twin_of[edge_id] = candidate
            twin_of[candidate] = edge_id
    result: dict[str, EdgeTwin] = {}
    for edge_id in ends:
        twin = twin_of.get(edge_id)
        is_twin_side = twin is not None and edge_id == f"-{twin}"
        result[edge_id] = EdgeTwin(
            canonical_edge_id=twin if is_twin_side and twin is not None else edge_id,
            twin_edge_id=twin,
            base_direction="ONE_WAY_FORWARD" if twin is None else "TWO_WAY",
        )
    return result


def canonical_edge_id(edge_id: str, twins: Mapping[str, EdgeTwin]) -> str:
    """The canonical edge of ``edge_id`` (ED-1, PA-22); an unknown ID maps to itself."""
    twin = twins.get(edge_id)
    return edge_id if twin is None else twin.canonical_edge_id


def _twins(roads: Roads) -> dict[str, EdgeTwin]:
    return pair_twins(
        {e.id: (e.properties.from_junction_id, e.properties.to_junction_id) for e in roads.edges}
    )


def network_summary(roads: Roads) -> ToolPayload:
    """Canonical edges and junctions, bounded to 500 and 300 (2.4).

    Edges: ``inStudyArea`` first, then ``edgeId``. A canonical edge whose twin exists is
    ``TWO_WAY``, any other is ``ONE_WAY_FORWARD``. Junctions: signalized first, then ID.
    """
    twins = _twins(roads)
    canonical = [
        e
        for e in roads.edges
        if canonical_edge_id(e.id, twins) == e.id and e.properties.allows_vehicles
    ]
    canonical.sort(key=lambda e: (not e.properties.in_study_area, e.id))
    shaped_edges: list[dict[str, Any]] = []
    for e in canonical:
        p = e.properties
        item: dict[str, Any] = {
            "edgeId": e.id,
            "fromJunctionId": p.from_junction_id,
            "toJunctionId": p.to_junction_id,
            "baseDirection": twins[e.id].base_direction,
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
    twins = _twins(roads)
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
        {"stopId": s.id, "edgeId": canonical_edge_id(s.properties.edge_id, twins)}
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
