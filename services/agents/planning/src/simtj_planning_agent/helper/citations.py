"""Citation and UI-action ledger of one Helper turn (pure).

Only tool code writes here, never the model. A claim that reaches the reply through a tool
becomes a ``HelperCitation``; the response is built from this ledger, so a citation cannot be
invented by the model, and memory is never a source (``MEMORY`` is not a contract source).
"""

import re
from typing import Any, Final

MAX_CITATIONS: Final = 20
MAX_HIGHLIGHT_ROUTES: Final = 50
SOURCES: Final = ("NETWORK_REVISION", "PATCH_SET", "TRANSIT_CATALOG")
# SumoIdSchema of @simtj/contracts: printable ASCII except "/", 1 to 128 characters. An id from
# the roads document that does not match cannot be cited (the response would be invalid).
SUMO_ID: Final = re.compile(r"[!-.0-~]{1,128}")

type Citation = dict[str, str]


class CitationLedger:
    def __init__(self) -> None:
        self._citations: dict[tuple[str, str, str], Citation] = {}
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

    def _add(self, kind: str, key: str, id_field: str, revision: str, source: str) -> bool:
        if source not in SOURCES:
            raise ValueError("unknown citation source")
        if SUMO_ID.fullmatch(key) is None:
            return False
        slot = (kind, key, source)
        if slot in self._citations:
            return True
        if len(self._citations) >= MAX_CITATIONS:
            return False
        self._citations[slot] = {
            "type": kind,
            id_field: key,
            "networkRevisionId": revision,
            "source": source,
        }
        return True

    def cite_edge(self, edge_id: str, revision: str, source: str = "NETWORK_REVISION") -> bool:
        return self._add("edge", edge_id, "edgeId", revision, source)

    def cite_junction(
        self, junction_id: str, revision: str, source: str = "NETWORK_REVISION"
    ) -> bool:
        return self._add("junction", junction_id, "junctionId", revision, source)

    def cite_route(self, route_id: str, revision: str, source: str = "TRANSIT_CATALOG") -> bool:
        return self._add("transitRoute", route_id, "routeId", revision, source)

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
