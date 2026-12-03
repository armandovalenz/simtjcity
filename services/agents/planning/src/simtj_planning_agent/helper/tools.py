"""The AI Helper tools: read-only, bound to one request.

Thirteen read-only tools and, for a caller who may propose edits in a full scenario scope, a
fourteenth that only drafts (``propose_scenario_edit``, ``proposal.py``). All are created from
code (no MCP, no tool loading):

- ``get_network_facts``    edges and junctions of the bound network revision by id
- ``get_signal_programs``  signal phases by traffic signal (``tlLogic``) id or junction id
- ``get_focus_area``       road segments and intersections in the map area the user is looking at,
  with whole-run congestion when a run is open (``focus_reads.py``)
- ``find_streets``         street and roundabout names of the network revision (``focus_reads.py``)
- ``get_transit_catalog``  transit routes (and their stops) of the bound network revision
- ``highlight_transit_routes``  asks the UI to highlight routes that exist in the catalog
- ``lookup_sumo_term``     the static SUMO glossary and, for a term it lacks, passages of the SUMO
                           knowledge base (``knowledge.py``)
- ``get_scenario``, ``get_scenario_version``, ``get_demand_revision``, ``get_zone_set``,
  ``list_runs``, ``get_run_results``: scenario configuration and run results
  (``scenario_reads.py``)
- ``propose_scenario_edit``  validates operations against the network revision, computes the
  before/after numbers and keeps one draft for the turn. It writes nothing (``proposal.py``).
- Only when the turn's context says ``Delegation: AVAILABLE``: ``get_scenario_stage``
  (``scenario_reads.py``) and the delegation tools of ``delegation.py``: a recommendations read
  and two tools that record one delegation request for the Helper_API and start nothing.
  Without the flag they are not registered and ``TOOL_SET_VERSION`` is unchanged.

The scope (project, study area, network revision, scenario, scenario version, locale) comes only
from the validated request and the caller's token, never from the model's arguments. Each read
goes through ``SimtjReadClient`` as the caller, so it passes the same authorizer and membership
checks as a direct user call. Every fact a tool returns is recorded as a citation by this code; a
tool that cannot cite an item (the 20-citation cap) does not return it.
"""

import hashlib
import re
from collections.abc import AsyncGenerator, Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from simtj_contracts import parse_contract
from simtj_contracts.canonical_json import canonical_json
from strands.types.tools import AgentTool, ToolResult, ToolSpec, ToolUse

from simtj_planning_agent.agent.untrusted import wrap_untrusted
from simtj_planning_agent.helper.citations import CitationLedger
from simtj_planning_agent.helper.delegation import (
    DELEGATION_TOOL_NAMES,
    DELEGATION_TOOL_SPECS,
    DelegationTools,
)
from simtj_planning_agent.helper.focus_reads import (
    FOCUS_TOOL_DESCRIPTIONS,
    FOCUS_TOOL_NAMES,
    FocusReads,
    FocusScope,
)
from simtj_planning_agent.helper.geometry import edge_geometry_facts
from simtj_planning_agent.helper.glossary import known_terms, lookup_term
from simtj_planning_agent.helper.knowledge import search as search_knowledge
from simtj_planning_agent.helper.proposal import (
    OPERATION_TYPES,
    PROPOSE_TOOL_NAME,
    ProposalContext,
    ProposalRejected,
    propose_scenario_edit,
)
from simtj_planning_agent.helper.scenario_reads import (
    SCENARIO_TOOL_DESCRIPTIONS,
    SCENARIO_TOOL_NAMES,
    STAGE_TOOL_DESCRIPTIONS,
    STAGE_TOOL_NAMES,
    ScenarioReads,
)
from simtj_planning_agent.helper.tool_errors import (
    INVALID as _INVALID,
)
from simtj_planning_agent.helper.tool_errors import (
    NOT_FOUND as _NOT_FOUND,
)
from simtj_planning_agent.helper.tool_errors import (
    UNAVAILABLE as _UNAVAILABLE,
)
from simtj_planning_agent.helper.tool_errors import (
    DataMissing,
)
from simtj_planning_agent.helper.tool_errors import (
    ToolError as _ToolError,
)
from simtj_planning_agent.helper.tool_errors import (
    ok_or_raise as _ok_or_raise,
)
from simtj_planning_agent.helper.untrusted_text import neutralize_payload
from simtj_planning_agent.tools.caps import payload_size
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.tools.roads import Roads, parse_roads
from simtj_planning_agent.tools.shaping import canonical_edge_id, pair_twins
from simtj_planning_agent.tools.simtj_client import SimtjReadClient

MAX_IDS_PER_CALL: Final = 20
# Shown with the passages of a glossary miss. It says what they are, not what to do: the system
# prompt owns the rules. ``frame`` tells whether a passage describes SUMO or SimTJ City.
_REFERENCE_NOTE: Final = {
    "en-US": (
        "The glossary has no entry. These passages are reference text about SUMO and SimTJ City. "
        "They explain concepts and hold no facts about this project. Each passage's frame says "
        "whether it describes SUMO in general or SimTJ City."
    ),
    "es-MX": (
        "El glosario no tiene una entrada. Estos pasajes son texto de referencia sobre SUMO y "
        "SimTJ City. Explican conceptos y no contienen datos de este proyecto. El frame de cada "
        "pasaje indica si describe SUMO en general o SimTJ City."
    ),
}
MAX_STOPS_PER_ROUTE: Final = 25
FEATURE_ID: Final = re.compile(r"[!-.0-~]{1,128}")
NO_NETWORK_REVISION: Final = {"available": False, "reason": "NO_NETWORK_REVISION"}

TOOL_NAMES: Final = (
    "get_network_facts",
    "get_signal_programs",
    "get_transit_catalog",
    "highlight_transit_routes",
    "lookup_sumo_term",
    *FOCUS_TOOL_NAMES,
    *SCENARIO_TOOL_NAMES,
)

_STR_LIST: Final = {
    "type": "array",
    "items": {"type": "string", "maxLength": 128},
    "maxItems": MAX_IDS_PER_CALL,
}


def _spec(name: str, description: str, properties: dict[str, Any]) -> ToolSpec:
    return {
        "name": name,
        "description": description,
        "inputSchema": {
            "json": {"type": "object", "properties": properties, "additionalProperties": False}
        },
    }


_OPERATION_SCHEMA: Final = {
    "type": "object",
    "description": (
        "One operation. Do not set opId, the server does. "
        "REVERSE_DIRECTION: edgeId. SET_EDGE_DIRECTION: edgeId, direction. "
        "SET_SIGNAL_PHASE: junctionId (the signal), phaseId, durationSeconds (whole seconds). "
        "UPSERT_TRANSIT_ROUTE: routeId, mode BUS, stopIds in travel order, headwayMinutes, "
        "optional name. REMOVE_TRANSIT_ROUTE: routeId. "
        "ADD_TRAFFIC_SIGNAL: junctionId of an intersection without a signal. "
        "REMOVE_TRAFFIC_SIGNAL: junctionId of an intersection with a signal."
    ),
    "properties": {
        "type": {"type": "string", "enum": list(OPERATION_TYPES)},
        "edgeId": {"type": "string", "maxLength": 128},
        "direction": {"type": "string", "enum": ["ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY"]},
        "junctionId": {"type": "string", "maxLength": 128},
        "phaseId": {"type": "string", "maxLength": 128},
        "durationSeconds": {"type": "integer"},
        "routeId": {"type": "string", "maxLength": 128},
        "name": {"type": "string", "maxLength": 200},
        "mode": {"type": "string", "enum": ["BUS"]},
        "stopIds": {"type": "array", "items": {"type": "string", "maxLength": 128}},
        "headwayMinutes": {"type": "integer"},
        "expectedEdgeRevision": {"type": "string", "maxLength": 80},
    },
    "required": ["type"],
    "additionalProperties": False,
}
_PROPOSE_SPEC: Final[ToolSpec] = {
    "name": PROPOSE_TOOL_NAME,
    "description": (
        "Draft ONE scenario edit for the user to review, accept or reject. Use it only when the "
        "user asks to change a street direction, a signal phase duration, to add or remove a "
        "traffic signal, or to change a transit route. It changes nothing and runs no simulation. "
        "Resolve ids with the read tools first. The "
        "result lists computedChange (before, after, delta, cycle total): quote those numbers "
        "and never calculate or convert one yourself. A rejection names the code and the ids; "
        "fix it once or explain. At most 20 operations."
    ),
    "inputSchema": {
        "json": {
            "type": "object",
            "properties": {
                "operations": {"type": "array", "items": _OPERATION_SCHEMA, "maxItems": 20},
                "rationale": {
                    "type": "string",
                    "maxLength": 2000,
                    "description": "Why, in the request language. A reason, never a prediction.",
                },
                "assumptions": {
                    "type": "array",
                    "items": {"type": "string", "maxLength": 500},
                    "maxItems": 9,
                },
                "risks": {
                    "type": "array",
                    "items": {"type": "string", "maxLength": 2000},
                    "maxItems": 10,
                },
            },
            "required": ["operations", "rationale"],
            "additionalProperties": False,
        }
    },
}
TOOL_SPECS: Final[tuple[ToolSpec, ...]] = (
    _spec(
        "get_network_facts",
        "Facts of road segments (edges) and intersections (junctions) of the current network "
        "revision, by id: for an edge its length in meters, lane count, speed limit, shape "
        "point count, bends and end junctions; for a junction its signal flag and incoming and "
        "outgoing edge counts. Pass the ids the user selected or asked about.",
        {"edgeIds": _STR_LIST, "junctionIds": _STR_LIST},
    ),
    _spec(
        "get_signal_programs",
        "Signal phases and cycle length (seconds) of traffic signals. Pass signalIds (the "
        "selected traffic signal ids in the map context) or junctionIds. With no arguments it "
        "reads the signals the user selected.",
        {"signalIds": _STR_LIST, "junctionIds": _STR_LIST},
    ),
    _spec(
        "get_transit_catalog",
        "Transit routes of the current network revision with stops and headway. Pass routeIds "
        "for specific routes, or none to list the first routes.",
        {"routeIds": _STR_LIST},
    ),
    _spec(
        "highlight_transit_routes",
        "Ask the map to highlight transit routes. Only ids that exist in the catalog are kept.",
        {"routeIds": _STR_LIST},
    ),
    _spec(
        "lookup_sumo_term",
        "Definition of a SUMO or SimTJ term (edge, junction, phase, headway, seed...).",
        {"term": {"type": "string", "maxLength": 64}},
    ),
    *(_spec(name, *FOCUS_TOOL_DESCRIPTIONS[name]) for name in FOCUS_TOOL_NAMES),
    *(_spec(name, *SCENARIO_TOOL_DESCRIPTIONS[name]) for name in SCENARIO_TOOL_NAMES),
    _PROPOSE_SPEC,
)
TOOL_SET_VERSION: Final = hashlib.sha256(
    canonical_json([dict(s) for s in TOOL_SPECS]).encode("utf-8")
).hexdigest()

# The tools that exist only when the turn's context says ``Delegation: AVAILABLE``. They are not
# in ``TOOL_SPECS``, so a turn with the flag off sees the same tools and the same version as before.
DELEGATION_TOOLS: Final = (*STAGE_TOOL_NAMES, *DELEGATION_TOOL_NAMES)
DELEGATION_SPECS: Final[tuple[ToolSpec, ...]] = (
    *(_spec(name, *STAGE_TOOL_DESCRIPTIONS[name]) for name in STAGE_TOOL_NAMES),
    *DELEGATION_TOOL_SPECS,
)
DELEGATION_TOOL_SET_VERSION: Final = hashlib.sha256(
    canonical_json([dict(s) for s in (*TOOL_SPECS, *DELEGATION_SPECS)]).encode("utf-8")
).hexdigest()


def tool_set_version(delegation: bool = False) -> str:
    return DELEGATION_TOOL_SET_VERSION if delegation else TOOL_SET_VERSION


@dataclass(frozen=True, slots=True)
class HelperScope:
    """From the validated request only. Area and revision are optional in the contract."""

    project_id: str
    area_id: str | None
    network_revision_id: str | None
    locale: str
    correlation_id: str
    scenario_id: str | None = None
    scenario_version_id: str | None = None
    run_id: str | None = None  # the run open in the replay (DC-52); needs a scenario
    selected_signal_ids: tuple[str, ...] = ()  # tlLogic ids the user selected (DC-53)
    focus: FocusScope = FocusScope()  # where the map is looking (DC-53)


def _ids(args: Mapping[str, Any], name: str) -> list[str]:
    """A validated, de-duplicated id list; raises ``_ToolError`` on a bad shape."""
    raw = args.get(name, [])
    if not isinstance(raw, Sequence) or isinstance(raw, str) or len(raw) > MAX_IDS_PER_CALL:
        raise _ToolError(dict(_INVALID))
    out: list[str] = []
    for item in raw:
        if not isinstance(item, str) or FEATURE_ID.fullmatch(item) is None:
            raise _ToolError(dict(_INVALID))
        if item not in out:
            out.append(item)
    return out


class HelperToolset:
    def __init__(
        self,
        scope: HelperScope,
        client: SimtjReadClient,
        ledger: ToolLedger,
        citations: CitationLedger,
        nonce: str,
        proposal: ProposalContext | None = None,
        delegation: bool = False,
    ) -> None:
        self.scope = scope
        self.proposal = proposal  # ``None``: propose_scenario_edit is not registered
        self._client = client
        self.ledger = ledger
        self.citations = citations
        self._nonce = nonce
        self._roads_memo: tuple[str, Any] | None = None
        self._scenario_reads = ScenarioReads(
            project_id=scope.project_id,
            area_id=scope.area_id,
            scenario_id=scope.scenario_id,
            scenario_version_id=scope.scenario_version_id,
            run_id=scope.run_id,
            client=client,
            citations=citations,
        )
        self._focus_reads = FocusReads(
            scope=scope.focus,
            roads=self._roads,
            scenario_reads=self._scenario_reads,
            citations=citations,
        )
        # ``None``: the delegation tools and get_scenario_stage are not registered.
        self.delegation: DelegationTools | None = (
            DelegationTools(
                project_id=scope.project_id,
                scenario_id=scope.scenario_id,
                scenario_version_id=scope.scenario_version_id,
                network_revision_id=scope.network_revision_id,
                client=client,
                scenario_reads=self._scenario_reads,
                has_draft=lambda: proposal is not None and proposal.holder.draft is not None,
            )
            if delegation
            else None
        )
        self.tool_text: list[str] = []  # every string the model saw from tools (numeric guard)

    # ------------------------------------------------------------------ reads
    def _roads(self) -> Roads | None:
        """The bound roads, ``None`` when the request names no revision or no study area.

        The study area is the request's, or the bound scenario's when the page sent none (the
        replay and comparison pages know the run's scenario, not its area). A failed scenario
        read is a tool error, memoized like a failed roads read, never ``NO_NETWORK_REVISION``.
        """
        revision_id = self.scope.network_revision_id
        if revision_id is None:
            return None
        if self._roads_memo is None:
            try:
                area_id = self._scenario_reads.bound_area_id()
                roads = None if area_id is None else self._read_roads(area_id, revision_id)
                self._roads_memo = ("ok", roads)
            except DataMissing:  # no scenario to take the area from: no area
                self._roads_memo = ("ok", None)
            except _ToolError as error:
                self._roads_memo = ("error", error.payload)
        kind, value = self._roads_memo
        if kind == "error":
            raise _ToolError(value)
        result: Roads | None = value
        return result

    def _read_roads(self, area_id: str, revision_id: str) -> Roads:
        project_id = self.scope.project_id
        body = _ok_or_raise(self._client.get_json(f"/projects/{project_id}/areas/{area_id}"))
        parsed = parse_contract("StudyArea", body)
        area = parsed.value if parsed.ok else None
        if area is None or area.status != "READY" or area.network_revision_id != revision_id:
            raise _ToolError(dict(_NOT_FOUND))
        path = f"/projects/{project_id}/areas/{area_id}/revisions/{revision_id}/artifacts/roads"
        presigned = _ok_or_raise(self._client.get_json(path))
        if not parse_contract("PresignedArtifact", presigned).ok:
            raise _ToolError(dict(_UNAVAILABLE))
        document = _ok_or_raise(self._client.get_presigned(presigned["url"]))
        try:
            roads = parse_roads(document)
        except ValueError as error:
            raise _ToolError(dict(_UNAVAILABLE)) from error
        if roads.network_revision_id != revision_id:
            raise _ToolError(dict(_NOT_FOUND))
        return roads

    # ------------------------------------------------------------------ tool bodies
    def _network_facts(self, args: Mapping[str, Any]) -> dict[str, Any]:
        edge_ids, junction_ids = _ids(args, "edgeIds"), _ids(args, "junctionIds")
        roads = self._roads()
        if roads is None:
            return dict(NO_NETWORK_REVISION)
        revision = roads.network_revision_id
        edges = {e.id: e for e in roads.edges}
        junctions = {j.id: j for j in roads.junctions}
        ends = {
            e.id: (e.properties.from_junction_id, e.properties.to_junction_id) for e in roads.edges
        }
        twins = pair_twins(ends)
        incoming: dict[str, int] = {}
        outgoing: dict[str, int] = {}
        for from_id, to_id in ends.values():
            outgoing[from_id] = outgoing.get(from_id, 0) + 1
            incoming[to_id] = incoming.get(to_id, 0) + 1
        out_edges, out_junctions, missing = [], [], {"edgeIds": [], "junctionIds": []}
        for edge_id in edge_ids:
            edge = edges.get(edge_id)
            if edge is None:
                missing["edgeIds"].append(edge_id)
            elif self.citations.cite_edge(edge_id, revision):
                p = edge.properties
                item: dict[str, Any] = {
                    "edgeId": edge_id,
                    "canonicalEdgeId": canonical_edge_id(edge_id, twins),
                    "fromJunctionId": p.from_junction_id,
                    "toJunctionId": p.to_junction_id,
                    "laneCount": p.lane_count,
                    "speedMps": p.speed_mps,
                    "speedKmh": round(p.speed_mps * 3.6, 1),
                    "allowsBus": p.allows_bus,
                    "inStudyArea": p.in_study_area,
                }
                if edge.geometry is not None:  # derived from the stored line, never guessed
                    item.update(edge_geometry_facts(edge.geometry.coordinates))
                if p.name is not None:
                    item["name"] = p.name
                out_edges.append(item)
            else:
                missing["edgeIds"].append(edge_id)  # not citable now, so not stated
        for junction_id in junction_ids:
            junction = junctions.get(junction_id)
            if junction is None:
                missing["junctionIds"].append(junction_id)
            elif self.citations.cite_junction(junction_id, revision):
                out_junctions.append(
                    {
                        "junctionId": junction_id,
                        "signalized": junction.properties.signalized,
                        "incomingEdgeCount": incoming.get(junction_id, 0),
                        "outgoingEdgeCount": outgoing.get(junction_id, 0),
                    }
                )
            else:
                missing["junctionIds"].append(junction_id)
        return {
            "networkRevisionId": revision,
            "edges": out_edges,
            "junctions": out_junctions,
            "notFound": missing,
        }

    def _signal_programs(self, args: Mapping[str, Any]) -> dict[str, Any]:
        signal_ids, junction_ids = _ids(args, "signalIds"), _ids(args, "junctionIds")
        if not signal_ids and not junction_ids:
            signal_ids = list(self.scope.selected_signal_ids)[:MAX_IDS_PER_CALL]
        roads = self._roads()
        if roads is None:
            return dict(NO_NETWORK_REVISION)
        revision = roads.network_revision_id
        junctions = {j.id: j for j in roads.junctions}
        programs: list[dict[str, Any]] = []
        missing: list[str] = []
        unsignalized: list[str] = []

        def program(junction_id: str, signal_id: str | None) -> bool:
            """Append the program of a signalized junction; ``False`` when it cannot be cited."""
            junction = junctions[junction_id]
            phases = junction.properties.signal_phases or []
            cited = (
                self.citations.cite_signal(signal_id, revision)
                if signal_id is not None
                else self.citations.cite_junction(junction_id, revision)
            )
            if not cited:
                return False
            item: dict[str, Any] = {"junctionId": junction_id}
            if signal_id is not None:
                item["signalId"] = signal_id
            item.update(
                phases=[
                    {"phaseId": p.phase_id, "durationSeconds": p.duration_seconds} for p in phases
                ],
                phaseCount=len(phases),
                cycleSeconds=sum(p.duration_seconds for p in phases),
            )
            programs.append(item)
            return True

        for signal_id in signal_ids:  # a tlLogic id is the id of its signalized junction
            junction = junctions.get(signal_id)
            if (
                junction is None
                or not junction.properties.signalized
                or not junction.properties.signal_phases
            ):
                missing.append(signal_id)
            elif not program(signal_id, signal_id):
                missing.append(signal_id)
        for junction_id in junction_ids:
            junction = junctions.get(junction_id)
            if junction is None:
                missing.append(junction_id)
            elif not junction.properties.signalized or not junction.properties.signal_phases:
                if self.citations.cite_junction(junction_id, revision):
                    unsignalized.append(junction_id)
                else:
                    missing.append(junction_id)
            elif not program(junction_id, None):
                missing.append(junction_id)
        return {
            "networkRevisionId": revision,
            "programs": programs,
            "notSignalized": unsignalized,
            "notFound": missing,
        }

    def _route_item(self, roads: Roads, route_id: str) -> dict[str, Any] | None:
        route = next((r for r in roads.transit_routes if r.route_id == route_id), None)
        if route is None:
            return None
        stop_edges = {s.id: s.properties.edge_id for s in roads.stops}
        item: dict[str, Any] = {
            "routeId": route.route_id,
            "headwayMinutes": route.headway_minutes,
            "stopCount": len(route.stop_ids),
            "stops": [
                {"stopId": sid, "edgeId": stop_edges.get(sid)}
                for sid in route.stop_ids[:MAX_STOPS_PER_ROUTE]
            ],
        }
        if route.name is not None:
            item["name"] = route.name
        return item

    def _transit_catalog(self, args: Mapping[str, Any]) -> dict[str, Any]:
        wanted = _ids(args, "routeIds")
        roads = self._roads()
        if roads is None:
            return dict(NO_NETWORK_REVISION)
        revision = roads.network_revision_id
        catalog = sorted(r.route_id for r in roads.transit_routes)
        listed = wanted or catalog[:MAX_IDS_PER_CALL]
        routes: list[dict[str, Any]] = []
        missing: list[str] = []
        for route_id in listed:
            item = self._route_item(roads, route_id)
            if item is not None and self.citations.cite_route(route_id, revision):
                routes.append(item)
            else:
                missing.append(route_id)
        return {
            "networkRevisionId": revision,
            "catalogRouteCount": len(catalog),
            "routes": routes,
            "notFound": missing if wanted else [],
            "listedOnlyFirst": (not wanted) and len(catalog) > MAX_IDS_PER_CALL,
        }

    def _highlight(self, args: Mapping[str, Any]) -> dict[str, Any]:
        wanted = _ids(args, "routeIds")
        roads = self._roads()
        if roads is None:
            return dict(NO_NETWORK_REVISION)
        known = {r.route_id for r in roads.transit_routes}
        valid = [r for r in wanted if r in known]
        kept = self.citations.highlight(valid)
        return {
            "highlighted": kept,
            "rejected": [r for r in wanted if r not in kept],
            "reason": "NOT_IN_CATALOG",
        }

    def _glossary(self, args: Mapping[str, Any]) -> dict[str, Any]:
        term = args.get("term")
        if not isinstance(term, str) or not term.strip() or len(term) > 64:
            raise _ToolError(dict(_INVALID))
        found = lookup_term(term, self.scope.locale)
        if found is not None:
            return {"found": True, **found}
        missing: dict[str, Any] = {"found": False, "knownTerms": list(known_terms())}
        passages = search_knowledge(term, self.scope.locale)
        if passages:  # no match means the exact answer a glossary miss always gave
            missing["reference"] = {
                "note": _REFERENCE_NOTE.get(self.scope.locale, _REFERENCE_NOTE["en-US"]),
                "passages": [
                    {"source": p.source, "frame": p.frame, "heading": p.heading, "text": p.text}
                    for p in passages
                ],
            }
        return missing

    def _propose(self, args: Mapping[str, Any]) -> dict[str, Any]:
        ctx = self.proposal
        if ctx is None:
            raise ValueError("unknown tool")
        if self.delegation is not None and self.delegation.holder.action is not None:
            raise _ToolError({"error": {"code": "ONE_ACTION_PER_TURN"}})  # one action per turn
        roads = self._roads()
        if roads is None:
            return dict(NO_NETWORK_REVISION)
        result, draft = propose_scenario_edit(
            args,
            roads=roads,
            ctx=ctx,
            tool_numbers=self.ledger.allowed_numbers,
            demand_revision_id=self._scenario_reads.demand_revision_id,
        )
        ctx.holder.draft = draft
        revision = roads.network_revision_id
        for op in draft.operations:  # best effort: a full citation ledger drops the rest
            if op["type"] in ("REVERSE_DIRECTION", "SET_EDGE_DIRECTION"):
                self.citations.cite_edge(op["edgeId"], revision)
            elif op["type"] in ("SET_SIGNAL_PHASE", "REMOVE_TRAFFIC_SIGNAL"):
                self.citations.cite_signal(op["junctionId"], revision)
            elif op["type"] == "ADD_TRAFFIC_SIGNAL":
                self.citations.cite_junction(op["junctionId"], revision)
            elif "routeId" in op and any(r.route_id == op["routeId"] for r in roads.transit_routes):
                self.citations.cite_route(op["routeId"], revision)
        return result

    # ------------------------------------------------------------------ dispatch
    def invoke(self, name: str, model_args: Mapping[str, Any] | None = None) -> str:
        bodies: dict[str, Callable[[Mapping[str, Any]], dict[str, Any]]] = {
            "get_network_facts": self._network_facts,
            "get_signal_programs": self._signal_programs,
            "get_transit_catalog": self._transit_catalog,
            "highlight_transit_routes": self._highlight,
            "lookup_sumo_term": self._glossary,
            **self._focus_reads.bodies(),
            **self._scenario_reads.bodies(),
            **({PROPOSE_TOOL_NAME: self._propose} if self.proposal is not None else {}),
            **(
                {**self._scenario_reads.stage_bodies(), **self.delegation.bodies()}
                if self.delegation is not None
                else {}
            ),
        }
        if name not in bodies:
            raise ValueError("unknown tool")
        args = model_args if isinstance(model_args, Mapping) else {}
        try:
            payload = bodies[name](args)
        except _ToolError as error:
            self.ledger.record(name, ok=False, error_code=error.payload["error"]["code"])
            text = wrap_untrusted(name, error.payload, self._nonce)
        except ProposalRejected as rejected:
            # A refusal is a normal tool outcome. It adds no model-supplied number to the ledger, so
            # a model cannot make a number quotable by putting it in a call that fails.
            payload = rejected.payload
            if self.proposal is not None:  # fail closed: the card must match the final reply
                self.proposal.holder.draft = None
            # Exception: the numbers the tool computed for a CYCLE_OUT_OF_RANGE refusal (limit,
            # base and resulting cycle, feasible value) are recorded, and only those, so the reply
            # may quote them. Nothing the model supplied is recorded.
            granted = {"numbers": sorted(int(n) for n in rejected.grounded_numbers)}
            self.ledger.record(
                name,
                ok=True,
                result=granted if rejected.grounded_numbers else None,
                result_bytes=payload_size(payload),
            )
            shown = neutralize_payload(payload)
            text = wrap_untrusted(name, shown, self._nonce)
            self.tool_text.append(canonical_json(shown))
        except DataMissing as missing:  # not an error: the data does not exist for this request
            payload = missing.payload
            self.ledger.record(name, ok=True, result=payload, result_bytes=payload_size(payload))
            shown = neutralize_payload(payload)
            text = wrap_untrusted(name, shown, self._nonce)
            self.tool_text.append(canonical_json(shown))
        else:
            self.ledger.record(name, ok=True, result=payload, result_bytes=payload_size(payload))
            # Names and glossary text are untrusted: neutralize before the model sees them.
            # Citations and highlights were already recorded above, from ids, by this code.
            shown = neutralize_payload(payload)
            text = wrap_untrusted(name, shown, self._nonce)
            self.tool_text.append(canonical_json(shown))
        return text

    def tools(self) -> tuple[AgentTool, ...]:
        names = (*TOOL_NAMES, PROPOSE_TOOL_NAME) if self.proposal is not None else TOOL_NAMES
        if self.delegation is not None:
            names = (*names, *DELEGATION_TOOLS)
        return tuple(HelperTool(name, self) for name in names)


class HelperTool(AgentTool):
    def __init__(self, name: str, toolset: HelperToolset) -> None:
        super().__init__()
        self._name = name
        self._toolset = toolset
        self._spec = next(s for s in (*TOOL_SPECS, *DELEGATION_SPECS) if s["name"] == name)

    @property
    def tool_name(self) -> str:
        return self._name

    @property
    def tool_spec(self) -> ToolSpec:
        return self._spec

    @property
    def tool_type(self) -> str:
        return "python"

    async def stream(
        self, tool_use: ToolUse, invocation_state: dict[str, Any], **kwargs: Any
    ) -> AsyncGenerator[Any, None]:
        text = self._toolset.invoke(self._name, tool_use.get("input"))
        result: ToolResult = {
            "toolUseId": tool_use["toolUseId"],
            "status": "success",
            "content": [{"text": text}],
        }
        yield result
