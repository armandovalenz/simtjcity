"""Citation and UI-action ledger of one Helper turn (pure).

Only tool code writes here, never the model. A claim that reaches the reply through a tool
becomes a ``HelperCitation``; the response is built from this ledger, so a citation cannot be
invented by the model, and memory is never a source (``MEMORY`` is not a contract source).
"""

import re
from typing import Any, Final

from simtj_contracts import D02_METRICS, HELPER_CITATION_SOURCES

MAX_CITATIONS: Final = 20
MAX_HIGHLIGHT_ROUTES: Final = 50
SOURCES: Final = tuple(HELPER_CITATION_SOURCES)
METRIC_SOURCE: Final = "RESULT_MANIFEST"

# SumoIdSchema of @simtj/contracts: printable ASCII except "/", 1 to 128 characters. An id from
# the roads document that does not match cannot be cited (the response would be invalid).
SUMO_ID: Final = re.compile(r"[!-.0-~]{1,128}")
# The id schemas of the scenario citations (DC-51). An id that does not match cannot be cited.
SCENARIO_ID: Final = re.compile(r"scn-[a-z0-9][a-z0-9-]{0,47}")
VERSION_ID: Final = re.compile(r"v[0-9]{6}")
DEMAND_ID: Final = re.compile(r"demand-[a-z0-9][a-z0-9-]{0,47}")
ZONE_SET_ID: Final = re.compile(r"zones-[a-z0-9][a-z0-9-]{0,47}")
RUN_ID: Final = re.compile(r"run-[a-z0-9][a-z0-9-]{0,47}")

type Citation = dict[str, str]
type Slot = tuple[str, tuple[tuple[str, str], ...], str]


class CitationLedger:
    def __init__(self) -> None:
        self._citations: dict[Slot, Citation] = {}
        self._highlighted: list[str] = []

    @property
    def citations(self) -> list[Citation]:
        return list(self._citations.values())

    @property
    def highlighted_route_ids(self) -> list[str]:
        return list(self._highlighted)

    @property
    def capacity(self) -> int:
        return MAX_CITATIONS - len(self._citations)

    def _add(
        self,
        kind: str,
        fields: dict[str, tuple[str, re.Pattern[str]]],
        revision: str,
        source: str,
    ) -> bool:
        """``fields`` maps a citation field to ``(value, id pattern)``; all must match."""
        if source not in SOURCES:
            raise ValueError("unknown citation source")
        for value, pattern in fields.values():
            if pattern.fullmatch(value) is None:
                return False
        slot: Slot = (kind, tuple((k, v[0]) for k, v in sorted(fields.items())), source)
        if slot in self._citations:
            return True
        if len(self._citations) >= MAX_CITATIONS:
            return False
        self._citations[slot] = {
            "type": kind,
            **{name: value for name, (value, _) in fields.items()},
            "networkRevisionId": revision,
            "source": source,
        }
        return True

    def cite_edge(self, edge_id: str, revision: str, source: str = "NETWORK_REVISION") -> bool:
        return self._add("edge", {"edgeId": (edge_id, SUMO_ID)}, revision, source)

    def cite_junction(
        self, junction_id: str, revision: str, source: str = "NETWORK_REVISION"
    ) -> bool:
        return self._add("junction", {"junctionId": (junction_id, SUMO_ID)}, revision, source)

    def cite_signal(self, signal_id: str, revision: str, source: str = "NETWORK_REVISION") -> bool:
        """A traffic signal (``tlLogic`` id, DC-53); source: network revision or patch set."""
        if source not in ("NETWORK_REVISION", "PATCH_SET"):
            return False
        return self._add("trafficSignal", {"signalId": (signal_id, SUMO_ID)}, revision, source)

    def cite_route(self, route_id: str, revision: str, source: str = "TRANSIT_CATALOG") -> bool:
        return self._add("transitRoute", {"routeId": (route_id, SUMO_ID)}, revision, source)

    def cite_scenario(self, scenario_id: str, revision: str) -> bool:
        return self._add(
            "scenario", {"scenarioId": (scenario_id, SCENARIO_ID)}, revision, "SCENARIO"
        )

    def cite_scenario_version(
        self, scenario_id: str, version_id: str, revision: str, source: str = "SCENARIO_VERSION"
    ) -> bool:
        fields = {
            "scenarioId": (scenario_id, SCENARIO_ID),
            "scenarioVersionId": (version_id, VERSION_ID),
        }
        return self._add("scenarioVersion", fields, revision, source)

    def cite_demand_revision(self, demand_id: str, revision: str) -> bool:
        fields = {"demandRevisionId": (demand_id, DEMAND_ID)}
        return self._add("demandRevision", fields, revision, "DEMAND_REVISION")

    def cite_zone_set(self, zone_set_id: str, revision: str) -> bool:
        fields = {"zoneSetRevisionId": (zone_set_id, ZONE_SET_ID)}
        return self._add("zoneSet", fields, revision, "ZONE_SET")

    def cite_run(self, run_id: str, revision: str) -> bool:
        return self._add("run", {"runId": (run_id, RUN_ID)}, revision, "RUN")

    def cite_metric(self, metric: str, run_id: str, revision: str) -> bool:
        """A D-02 metric of a run. Only ``RESULT_MANIFEST`` is a valid source (product rule 5)."""
        if metric not in D02_METRICS:
            return False
        fields = {"metric": (metric, re.compile(re.escape(metric))), "runId": (run_id, RUN_ID)}
        return self._add("metric", fields, revision, METRIC_SOURCE)

    def highlight(self, route_ids: list[str]) -> list[str]:
        """Record catalog-verified route ids (the caller verified them); returns those kept."""
        kept: list[str] = []
        for route_id in route_ids:
            if route_id in self._highlighted:
                kept.append(route_id)
            elif len(self._highlighted) < MAX_HIGHLIGHT_ROUTES:
                self._highlighted.append(route_id)
                kept.append(route_id)
        return kept

    def ui_actions(self) -> list[dict[str, Any]]:
        if not self._highlighted:
            return []
        return [{"type": "highlightTransitRoutes", "routeIds": list(self._highlighted)}]
