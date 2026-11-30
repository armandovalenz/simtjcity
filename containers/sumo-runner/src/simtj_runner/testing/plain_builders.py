"""Small plain networks and contract operations for the Patch_Applier tests."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from simtj_contracts import PatchSet

from simtj_runner.patch.plain import (
    Elem,
    PlainConnection,
    PlainCrossing,
    PlainEdge,
    PlainLane,
    PlainNetwork,
    PlainNode,
    PlainPhase,
    PlainTlLogic,
)

LOCATION = Elem(
    "location",
    (
        ("netOffset", "0.00,0.00"),
        ("convBoundary", "0.00,0.00,1000.00,1000.00"),
        ("origBoundary", "-117.02,32.52,-117.01,32.53"),
        ("projParameter", "+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs"),
    ),
)


def node(
    node_id: str, x: float, y: float, node_type: str = "priority", tl: str | None = None
) -> PlainNode:
    attrs = [("id", node_id), ("x", f"{x:.2f}"), ("y", f"{y:.2f}"), ("type", node_type)]
    if tl is not None:
        attrs.append(("tl", tl))
    return PlainNode("node", tuple(attrs))


def _points(shape: Sequence[tuple[float, float]]) -> str:
    return " ".join(f"{x:.2f},{y:.2f}" for x, y in shape)


def edge(
    edge_id: str,
    from_node: str,
    to_node: str,
    shape: Sequence[tuple[float, float]] | None = None,
    *,
    lanes: int = 1,
    speed: str = "13.89",
    spread: str | None = None,
    edge_type: str = "highway.residential",
    allow: str | None = None,
) -> PlainEdge:
    attrs: list[tuple[str, str]] = [
        ("id", edge_id),
        ("from", from_node),
        ("to", to_node),
        ("priority", "1"),
        ("type", edge_type),
        ("numLanes", str(lanes)),
        ("speed", speed),
    ]
    if shape is not None:
        attrs.append(("shape", _points(shape)))
    if allow is not None:
        attrs.append(("allow", allow))
    if spread is not None:
        attrs.append(("spreadType", spread))
    children = []
    for index in range(lanes):
        lane_attrs = [("index", str(index)), ("speed", speed)]
        if shape is not None:
            lane_attrs.append(("shape", _points([(x, y + 1.6 * (index + 1)) for x, y in shape])))
        children.append(
            PlainLane(
                "lane",
                tuple(lane_attrs),
                (Elem("param", (("key", "origId"), ("value", edge_id.lstrip("-"))), ()),),
            )
        )
    return PlainEdge("edge", tuple(attrs), tuple(children))


def connection(
    from_edge: str, to_edge: str, from_lane: int = 0, to_lane: int = 0
) -> PlainConnection:
    return PlainConnection(
        "connection",
        (
            ("from", from_edge),
            ("to", to_edge),
            ("fromLane", str(from_lane)),
            ("toLane", str(to_lane)),
        ),
    )


def tl_connection(from_edge: str, to_edge: str, tl: str, link_index: int) -> PlainConnection:
    return PlainConnection(
        "connection",
        (
            ("from", from_edge),
            ("to", to_edge),
            ("fromLane", "0"),
            ("toLane", "0"),
            ("tl", tl),
            ("linkIndex", str(link_index)),
        ),
    )


def crossing(node_id: str, edges: str) -> PlainCrossing:
    return PlainCrossing(
        "crossing", (("node", node_id), ("edges", edges), ("priority", "1"), ("width", "4.00"))
    )


def tl_logic(
    tl_id: str, phases: Sequence[tuple[str, str]], program_id: str = "0", offset: str = "0"
) -> PlainTlLogic:
    return PlainTlLogic(
        "tlLogic",
        (("id", tl_id), ("type", "static"), ("programID", program_id), ("offset", offset)),
        tuple(PlainPhase("phase", (("duration", d), ("state", s))) for d, s in phases),
    )


def network(
    nodes: Sequence[PlainNode],
    edges: Sequence[PlainEdge],
    connections: Sequence[PlainConnection] = (),
    tl_logics: Sequence[PlainTlLogic] = (),
    tl_connections: Sequence[PlainConnection] = (),
    crossings: Sequence[PlainCrossing] = (),
) -> PlainNetwork:
    return PlainNetwork(
        location=LOCATION,
        nodes=tuple(nodes),
        edges=tuple(edges),
        connections=tuple(connections),
        crossings=tuple(crossings),
        tl_logics=tuple(tl_logics),
        tl_connections=tuple(tl_connections),
        types=(Elem("type", (("id", "highway.residential"), ("priority", "9"))),),
    )


def small_network() -> PlainNetwork:
    """A, B (signalized), C, D on a line: ``e1`` and ``-e1`` are a twin pair, ``e2`` and ``e3``
    are lone edges. A crossing sits at B."""
    return network(
        nodes=[
            node("A", 0, 0),
            node("B", 100, 0, "traffic_light"),
            node("C", 200, 0),
            node("D", 300, 0),
        ],
        edges=[
            edge("-e1", "B", "A", [(100, 0), (0, 0)], spread="center"),
            edge("e1", "A", "B", [(0, 0), (50, 10), (100, 0)], spread="center"),
            edge("e2", "B", "C", [(100, 0), (200, 0)], lanes=2),
            edge("e3", "C", "D", [(200, 0), (250, 10), (300, 0)]),
        ],
        connections=[
            connection("e1", "e2"),
            connection("-e1", "e1"),
            connection("e2", "e3"),
        ],
        crossings=[crossing("B", "e1 -e1")],
        tl_logics=[tl_logic("B", [("40", "GG"), ("5", "yy"), ("35", "rr")])],
        tl_connections=[tl_connection("e1", "e2", "B", 0), tl_connection("-e1", "e1", "B", 1)],
    )


def operations(raw: Sequence[Mapping[str, Any]]) -> list[Any]:
    """Contract operation models, validated through ``PatchSet`` (camelCase wire names)."""
    patch = PatchSet.model_validate(
        {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": "net-test",
            "operations": list(raw),
        }
    )
    return list(patch.operations)


def direction_op(op_id: str, edge_id: str, direction: str | None = None) -> dict[str, Any]:
    if direction is None:
        return {"opId": op_id, "type": "REVERSE_DIRECTION", "edgeId": edge_id}
    return {"opId": op_id, "type": "SET_EDGE_DIRECTION", "edgeId": edge_id, "direction": direction}


def signal_op(op_id: str, junction_id: str, phase_id: str, seconds: int) -> dict[str, Any]:
    return {
        "opId": op_id,
        "type": "SET_SIGNAL_PHASE",
        "junctionId": junction_id,
        "phaseId": phase_id,
        "durationSeconds": seconds,
    }


def upsert_route_op(
    op_id: str, route_id: str, stop_ids: Sequence[str], headway_minutes: int
) -> dict[str, Any]:
    return {
        "opId": op_id,
        "type": "UPSERT_TRANSIT_ROUTE",
        "routeId": route_id,
        "mode": "BUS",
        "stopIds": list(stop_ids),
        "headwayMinutes": headway_minutes,
    }


def remove_route_op(op_id: str, route_id: str) -> dict[str, Any]:
    return {"opId": op_id, "type": "REMOVE_TRANSIT_ROUTE", "routeId": route_id}


def signal_topology_op(op_id: str, junction_id: str, *, add: bool) -> dict[str, Any]:
    return {
        "opId": op_id,
        "type": "ADD_TRAFFIC_SIGNAL" if add else "REMOVE_TRAFFIC_SIGNAL",
        "junctionId": junction_id,
    }
