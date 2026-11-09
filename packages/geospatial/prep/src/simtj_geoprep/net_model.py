"""Pure, frozen model of a built SUMO network (input of the Topology_Validator, Requirement 9).

``NetModel`` holds no ``sumolib`` object. ``net_model_from_sumolib`` is the one adapter that
reads a ``sumolib`` ``Net`` (loaded with ``withInternal=True`` and ``withPrograms=True``).
IDs are SUMO IDs of one network revision.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

NORMAL_FUNCTION = ""  # sumolib's ``Edge.getFunction()`` for a non-internal edge
PASSENGER_CLASS = "passenger"  # GP-14: the vehicle-permitted class


@dataclass(frozen=True)
class NetLane:
    lane_id: str
    allow: frozenset[str]  # allowed vehicle classes


@dataclass(frozen=True)
class NetEdge:
    edge_id: str
    function: str  # "" normal; "internal", "connector", "crossing", "walkingarea"
    lanes: tuple[NetLane, ...]
    in_study_area: bool

    @property
    def is_normal(self) -> bool:
        return self.function == NORMAL_FUNCTION

    @property
    def is_vehicle_permitted(self) -> bool:
        """GP-14: at least one lane allows ``passenger``."""
        return any(PASSENGER_CLASS in lane.allow for lane in self.lanes)


@dataclass(frozen=True)
class NetConnection:
    junction_id: str  # junction the connection passes through
    from_edge_id: str
    to_edge_id: str
    from_lane_id: str
    to_lane_id: str


@dataclass(frozen=True)
class NetJunction:
    junction_id: str
    tls_id: str | None  # set when the junction is signal-controlled
    controlled_link_count: int  # links controlled by ``tls_id``; 0 when ``tls_id`` is None


@dataclass(frozen=True)
class NetPhase:
    duration: float
    state: str


@dataclass(frozen=True)
class NetTlsProgram:
    tls_id: str
    program_id: str
    phases: tuple[NetPhase, ...]


@dataclass(frozen=True)
class NetModel:
    edges: tuple[NetEdge, ...]
    connections: tuple[NetConnection, ...]
    junctions: tuple[NetJunction, ...]
    tls_programs: tuple[NetTlsProgram, ...]


def net_model_from_sumolib(
    net: Any, in_study_area: Callable[[Any], bool] = lambda _edge: True
) -> NetModel:
    """Build a ``NetModel`` from a ``sumolib`` ``Net``.

    ``in_study_area`` receives a ``sumolib`` edge and says whether it intersects the study
    area box (2.5). Output order is sorted by ID so equal networks give equal models.
    """
    edges: list[NetEdge] = []
    connections: list[NetConnection] = []
    for edge in net.getEdges(withInternal=True):
        lanes = tuple(
            NetLane(lane.getID(), frozenset(lane.getPermissions())) for lane in edge.getLanes()
        )
        normal = edge.getFunction() == NORMAL_FUNCTION
        edges.append(
            NetEdge(edge.getID(), edge.getFunction(), lanes, bool(in_study_area(edge)) and normal)
        )
        if not normal:
            continue
        junction_id = edge.getToNode().getID()
        for conns in edge.getOutgoing().values():
            for conn in conns:
                connections.append(
                    NetConnection(
                        junction_id,
                        edge.getID(),
                        conn.getTo().getID(),
                        conn.getFromLane().getID(),
                        conn.getToLane().getID(),
                    )
                )

    tls_by_id = {tls.getID(): tls for tls in net.getTrafficLights()}
    junctions: list[NetJunction] = []
    for node in net.getNodes():
        if node.getType() == "internal":
            continue
        tls_id = node.getTLSID()
        link_count = 0
        if tls_id is not None and tls_id in tls_by_id:
            links = tls_by_id[tls_id].getLinks()
            link_count = (max(links) + 1) if links else 0
        junctions.append(NetJunction(node.getID(), tls_id, link_count))

    programs = [
        NetTlsProgram(
            tls.getID(),
            program_id,
            tuple(NetPhase(float(p.duration), p.state) for p in program.getPhases()),
        )
        for tls in tls_by_id.values()
        for program_id, program in tls.getPrograms().items()
    ]
    return NetModel(
        edges=tuple(sorted(edges, key=lambda e: e.edge_id)),
        connections=tuple(
            sorted(
                connections,
                key=lambda c: (c.junction_id, c.from_lane_id, c.to_lane_id),
            )
        ),
        junctions=tuple(sorted(junctions, key=lambda j: j.junction_id)),
        tls_programs=tuple(sorted(programs, key=lambda p: (p.tls_id, p.program_id))),
    )
