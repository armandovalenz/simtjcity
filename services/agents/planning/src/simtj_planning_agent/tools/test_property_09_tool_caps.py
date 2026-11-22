from typing import Any

from hypothesis import given

from simtj_planning_agent.limits import (
    MAX_NETWORK_EDGES,
    MAX_NETWORK_JUNCTIONS,
    MAX_SIGNAL_JUNCTIONS,
    MAX_TRANSIT_ROUTES,
    TOOL_MAX_RESPONSE_BYTES,
)
from simtj_planning_agent.testing.strategies import roads_documents
from simtj_planning_agent.tools.caps import cap_result, payload_size
from simtj_planning_agent.tools.roads import parse_roads
from simtj_planning_agent.tools.shaping import network_summary, signal_programs, transit_routes


def _is_canonical(edge_id: str, all_ids: set[str]) -> bool:
    return not (edge_id.startswith("-") and edge_id[1:] in all_ids)


def _oracle_edges(doc: dict[str, Any]) -> list[str]:
    """Independent expectation: canonical, vehicle-allowing edges, study area first, then ID."""
    feats = [f for f in doc["features"] if f["properties"]["kind"] == "edge"]
    ids = {f["id"] for f in feats}
    keep = [f for f in feats if _is_canonical(f["id"], ids) and f["properties"]["allowsVehicles"]]
    keep.sort(key=lambda f: (not f["properties"]["inStudyArea"], f["id"]))
    return [f["id"] for f in keep]


@given(roads_documents())
def test_property_9_tool_results_respect_count_and_byte_caps(doc: dict[str, Any]) -> None:
    """Feature: ai-planning-agent, Property 9: Tool results respect count and byte caps

    Validates: Requirements 2.4, 2.5, 2.6, 2.9
    """
    roads = parse_roads(doc)
    all_edge_ids = {f["id"] for f in doc["features"] if f["properties"]["kind"] == "edge"}

    shaped = network_summary(roads)
    capped = cap_result(shaped)
    expected_edges = _oracle_edges(doc)
    kept_edges = [e["edgeId"] for e in capped["edges"]]
    assert kept_edges == expected_edges[: len(kept_edges)]  # prefix of the shaped list
    assert (
        len(shaped["edges"]) <= MAX_NETWORK_EDGES
        and len(shaped["junctions"]) <= MAX_NETWORK_JUNCTIONS
    )
    assert all(_is_canonical(i, all_edge_ids) for i in kept_edges)
    assert shaped["truncated"] == (
        len(expected_edges) > MAX_NETWORK_EDGES or len(doc_junctions(doc)) > MAX_NETWORK_JUNCTIONS
    )

    signals = cap_result(signal_programs(roads))
    signalized = sorted(
        f["id"]
        for f in doc["features"]
        if f["properties"]["kind"] == "junction" and f["properties"]["signalized"]
    )
    kept_signals = [s["junctionId"] for s in signals["signals"]]
    assert len(kept_signals) <= MAX_SIGNAL_JUNCTIONS
    assert kept_signals == signalized[: len(kept_signals)]
    assert signals["truncated"] == (len(kept_signals) < len(signalized))

    transit = cap_result(transit_routes(roads))
    route_ids = sorted(r["routeId"] for r in doc["transitRoutes"])
    kept_routes = [r["routeId"] for r in transit["routes"]]
    assert len(kept_routes) <= MAX_TRANSIT_ROUTES
    assert kept_routes == route_ids[: len(kept_routes)]
    assert all(_is_canonical(s["edgeId"], all_edge_ids) for s in transit["stops"])
    assert transit["truncated"] == (len(kept_routes) < len(route_ids))

    for payload in (capped, signals, transit):
        assert payload_size(payload) <= TOOL_MAX_RESPONSE_BYTES
    # truncated is true exactly when the byte cap dropped something beyond the count limit
    assert capped["truncated"] == (
        shaped["truncated"]
        or len(capped["edges"]) < len(shaped["edges"])
        or len(capped["junctions"]) < len(shaped["junctions"])
    )


def doc_junctions(doc: dict[str, Any]) -> list[str]:
    return [f["id"] for f in doc["features"] if f["properties"]["kind"] == "junction"]
