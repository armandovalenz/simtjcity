"""Place names for the operations of a patch set (spin-agent-delegation 3a.1, requirements 23, 24).

A recommendation names the road segments, intersections and traffic signals it refers to as
structured targets. The names and ids come from this module, which reads them from the network
revision's ``roads.geojson``: the model copies them from the tool result and never writes one.
The Helper_API checks every target against the same document with the same rules
(``services/api/src/adapters/aws/network-feature-lookup.ts``), and the Output_Guard checks that
each target of a report is one this module returned (``UNRESOLVED_TARGET``).

Naming rules (identical to the Helper_API lookup):

- ``ROAD_SEGMENT``: ``displayName`` is the street name. ``crossStreets`` is added only when the
  name is shared by more than one road segment of the revision and the other named streets at its
  two ends are one or two names, sorted.
- ``INTERSECTION``: the distinct street names of the road segments that meet there, sorted and
  joined with `` / `` (neutral on purpose: names are never translated).
- ``TRAFFIC_SIGNAL``: the signalized junction whose id is the ``tlsId``, named as its intersection.
- A feature with no street name has no ``displayName``. Nothing here invents one.

A name is data written by people. One that changes when it is neutralized (control characters,
angle brackets, a length over the contract limit) is not offered at all, so a hostile name never
reaches the model and the place is simply absent from the result.
"""

import re
import unicodedata
from collections.abc import Mapping, Sequence
from typing import Any, Final

from simtj_evaluation_agent.contracts import (
    MAX_RECOMMENDATION_CROSS_STREETS,
    MAX_RECOMMENDATION_TARGET_NAME_LENGTH,
    MAX_RECOMMENDATION_TARGETS,
)

INTERSECTION_NAME_SEPARATOR: Final = " / "
_HIDDEN: Final = re.compile(
    "[\x00-\x1f\x7f-\x9f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff<>]"
)
_SUMO_ID: Final = re.compile(r"[!-.0-~]{1,128}")

# Operation type -> (target field, place kind). A signal edit names the signal; adding a signal
# names the intersection it is added to. Transit operations name no street place.
_PLACE_OF_OPERATION: Final[Mapping[str, tuple[str, str]]] = {
    "REVERSE_DIRECTION": ("edgeId", "ROAD_SEGMENT"),
    "SET_EDGE_DIRECTION": ("edgeId", "ROAD_SEGMENT"),
    "SET_SIGNAL_PHASE": ("junctionId", "TRAFFIC_SIGNAL"),
    "REMOVE_TRAFFIC_SIGNAL": ("junctionId", "TRAFFIC_SIGNAL"),
    "ADD_TRAFFIC_SIGNAL": ("junctionId", "INTERSECTION"),
}


def is_safe_name(name: Any) -> bool:
    """A name the model may see: a non-empty string that neutralizing would not change."""
    if not isinstance(name, str) or not name.strip():
        return False
    if len(name) > MAX_RECOMMENDATION_TARGET_NAME_LENGTH:
        return False
    return name == unicodedata.normalize("NFKC", name) and _HIDDEN.search(name) is None


class RoadsIndex:
    """The facts of one ``roads.geojson`` the naming rules need."""

    def __init__(self, document: Mapping[str, Any]) -> None:
        self.network_revision_id: str = str(document.get("networkRevisionId", ""))
        self.edge_name: dict[str, str | None] = {}
        self._edge_ends: dict[str, tuple[str, str]] = {}
        self._junctions: set[str] = set()
        self._signalized: set[str] = set()
        self._junction_names: dict[str, list[str]] = {}
        self._name_count: dict[str, int] = {}
        features = document.get("features")
        for feature in features if isinstance(features, list) else []:
            if not isinstance(feature, Mapping):
                continue
            props = feature.get("properties")
            feature_id = feature.get("id")
            if not isinstance(props, Mapping) or not isinstance(feature_id, str):
                continue
            if props.get("kind") == "edge":
                self._add_edge(feature_id, props)
            elif props.get("kind") == "junction":
                self._junctions.add(feature_id)
                if props.get("signalized") is True:
                    self._signalized.add(feature_id)

    def _add_edge(self, edge_id: str, props: Mapping[str, Any]) -> None:
        name = props.get("name")
        name = name if isinstance(name, str) and name != "" else None
        self.edge_name[edge_id] = name
        ends = (str(props.get("fromJunctionId", "")), str(props.get("toJunctionId", "")))
        self._edge_ends[edge_id] = ends
        if name is not None:
            self._name_count[name] = self._name_count.get(name, 0) + 1
        for junction_id in ends:
            names = self._junction_names.setdefault(junction_id, [])
            if name is not None:
                names.append(name)

    def segment(self, edge_id: str) -> dict[str, Any] | None:
        """Facts of a road segment, ``None`` when the id is not in the revision."""
        if edge_id not in self.edge_name:
            return None
        name = self.edge_name[edge_id]
        if name is None:
            return {}
        facts: dict[str, Any] = {"displayName": name}
        if self._name_count.get(name, 0) < 2:
            return facts
        others = sorted(
            {
                other
                for junction_id in self._edge_ends[edge_id]
                for other in self._junction_names.get(junction_id, [])
                if other != name
            }
        )
        if 1 <= len(others) <= MAX_RECOMMENDATION_CROSS_STREETS:
            facts["crossStreets"] = others
        return facts

    def _junction_facts(self, junction_id: str) -> dict[str, Any]:
        names = sorted(set(self._junction_names.get(junction_id, [])))
        return {"displayName": INTERSECTION_NAME_SEPARATOR.join(names)} if names else {}

    def intersection(self, junction_id: str) -> dict[str, Any] | None:
        return self._junction_facts(junction_id) if junction_id in self._junctions else None

    def signal(self, junction_id: str) -> dict[str, Any] | None:
        return self._junction_facts(junction_id) if junction_id in self._signalized else None

    def facts(self, kind: str, feature_id: str) -> dict[str, Any] | None:
        lookup = {
            "ROAD_SEGMENT": self.segment,
            "INTERSECTION": self.intersection,
            "TRAFFIC_SIGNAL": self.signal,
        }.get(kind)
        return lookup(feature_id) if lookup is not None else None


def _offered(index: RoadsIndex, kind: str, feature_id: str) -> dict[str, Any] | None:
    """One place of the result, or ``None`` when it does not resolve or its name is unsafe."""
    if _SUMO_ID.fullmatch(feature_id) is None:
        return None
    facts = index.facts(kind, feature_id)
    if facts is None:
        return None
    name = facts.get("displayName")
    if name is not None and not is_safe_name(name):
        return None
    if not all(is_safe_name(street) for street in facts.get("crossStreets", ())):
        return None
    place: dict[str, Any] = {
        "kind": kind,
        "id": feature_id,
        "networkRevisionId": index.network_revision_id,
    }
    place.update(facts)
    return place


def resolve_places(
    index: RoadsIndex, operations: Sequence[Mapping[str, Any]]
) -> list[dict[str, Any]]:
    """The places the operations act on, in operation order, without duplicates.

    Capped at ``MAX_RECOMMENDATION_TARGETS`` (the most a report can name). An operation that
    names no street place (a transit route) adds nothing.
    """
    places: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for operation in operations:
        spec = _PLACE_OF_OPERATION.get(str(operation.get("type")))
        feature_id = operation.get(spec[0]) if spec is not None else None
        if spec is None or not isinstance(feature_id, str) or (spec[1], feature_id) in seen:
            continue
        seen.add((spec[1], feature_id))
        place = _offered(index, spec[1], feature_id)
        if place is not None:
            places.append(place)
        if len(places) >= MAX_RECOMMENDATION_TARGETS:
            break
    return places


def same_place(left: Mapping[str, Any], right: Mapping[str, Any]) -> bool:
    """Two targets are the same place: same kind, id, revision, name and cross streets."""
    keys = ("kind", "id", "networkRevisionId", "displayName")
    if any(left.get(k) != right.get(k) for k in keys):
        return False
    return sorted(left.get("crossStreets", ())) == sorted(right.get("crossStreets", ()))
