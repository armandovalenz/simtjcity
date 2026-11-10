"""Direction operations on netconvert's plain XML (design "Patch_Applier", task 13.2).

``apply_direction_ops`` is pure. netconvert never interprets a direction operation: the runner
edits the plain export and netconvert only rebuilds from it (the answer to 2d-editor G-11).
Twins follow ED-1: the canonical edge ``E`` (a to b) and its twin ``-E`` (b to a).

Base of canonical ``E``, operation, plain-XML change, id-map entry:

- twin pair, ``SET_EDGE_DIRECTION ONE_WAY_FORWARD``: delete ``-E``; ``-E`` REMOVED.
- twin pair, ``SET_EDGE_DIRECTION ONE_WAY_REVERSE``: delete ``E``; ``E`` REMOVED.
- twin pair, ``SET_EDGE_DIRECTION TWO_WAY``: none.
- twin pair, ``REVERSE_DIRECTION``: rejected (exit 3).
- lone, ``SET_EDGE_DIRECTION ONE_WAY_FORWARD``: none.
- lone, ``ONE_WAY_REVERSE`` or ``REVERSE_DIRECTION``: swap from/to, reverse shape; ``E`` REVERSED.
- lone, ``SET_EDGE_DIRECTION TWO_WAY``: add ``-E`` with the reversed shape and ``spreadType``
  "right" on both; ``-E`` ADDED.
- non-canonical ``-E``, any operation: rejected (exit 3).
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any, Final, Protocol

from simtj_runner.errors import validation_failure
from simtj_runner.patch.plain import (
    PlainConnection,
    PlainCrossing,
    PlainEdge,
    PlainLane,
    PlainNetwork,
    PlainRoundabout,
    PlainTlLogic,
    reverse_shape,
)

DIRECTION_OP_TYPES: Final[frozenset[str]] = frozenset({"SET_EDGE_DIRECTION", "REVERSE_DIRECTION"})


class DirectionOperation(Protocol):
    """The fields of the contract ``SET_EDGE_DIRECTION`` and ``REVERSE_DIRECTION`` operations."""

    @property
    def type(self) -> str: ...
    @property
    def op_id(self) -> str: ...
    @property
    def edge_id(self) -> str: ...


@dataclass(frozen=True)
class IdChange:
    """One entry of ``candidate-id-map.json``."""

    kind: str  # EDGE | JUNCTION | TLS_PROGRAM | ROUTE | STOP
    id: str
    change: str  # REMOVED | ADDED | REVERSED | REGENERATED | PROGRAM_ADDED | ROUTE_*
    op_ids: tuple[str, ...]


def reverse_edge_id(edge_id: str) -> str:
    """The twin ID of an edge: ``E`` gives ``-E`` and ``-E`` gives ``E``."""
    return edge_id[1:] if edge_id.startswith("-") else f"-{edge_id}"


def find_twins(plain: PlainNetwork) -> dict[str, str]:
    """``{canonical E: twin -E}`` for every pair whose junctions are swapped (ED-1)."""
    by_id = plain.edge_by_id()
    twins: dict[str, str] = {}
    for edge in plain.edges:
        if not edge.id.startswith("-"):
            continue
        canonical = by_id.get(edge.id[1:])
        if (
            canonical is not None
            and canonical.from_node == edge.to_node
            and canonical.to_node == edge.from_node
        ):
            twins[canonical.id] = edge.id
    return twins


# --- per-operation decisions -------------------------------------------------------------

REMOVE_TWIN = "REMOVE_TWIN"
REMOVE_CANONICAL = "REMOVE_CANONICAL"
REVERSE_LONE = "REVERSE_LONE"
ADD_REVERSE = "ADD_REVERSE"


@dataclass(frozen=True)
class _Effect:
    action: str
    op_id: str
    edge_id: str  # the target edge E as named by the operation


def _direction_of(op: Any) -> str | None:
    return getattr(op, "direction", None)


def _decide(
    op: DirectionOperation,
    edges: Mapping[str, PlainEdge],
    twins: Mapping[str, str],
    twin_ids: frozenset[str],
) -> _Effect | None:
    """The effect of one operation, ``None`` when it changes nothing; raises on a bad target."""
    edge_id = op.edge_id
    if edge_id not in edges or edge_id in twin_ids:
        # unknown edge, or a non-canonical twin of a pair (ED-1)
        raise validation_failure("DIRECTION_TARGET_INVALID", opId=op.op_id, edgeId=edge_id)
    is_pair = edge_id in twins
    if op.type == "REVERSE_DIRECTION":
        if is_pair:
            raise validation_failure("DIRECTION_TARGET_INVALID", opId=op.op_id, edgeId=edge_id)
        return _Effect(REVERSE_LONE, op.op_id, edge_id)
    direction = _direction_of(op)
    if is_pair:
        if direction == "ONE_WAY_FORWARD":
            return _Effect(REMOVE_TWIN, op.op_id, edge_id)
        if direction == "ONE_WAY_REVERSE":
            return _Effect(REMOVE_CANONICAL, op.op_id, edge_id)
        if direction == "TWO_WAY":
            return None
    else:
        if direction == "ONE_WAY_FORWARD":
            return None
        if direction == "ONE_WAY_REVERSE":
            return _Effect(REVERSE_LONE, op.op_id, edge_id)
        if direction == "TWO_WAY":
            if reverse_edge_id(edge_id) in edges:  # X-14: the reverse ID is a non-twin edge
                raise validation_failure("DIRECTION_TARGET_INVALID", opId=op.op_id, edgeId=edge_id)
            return _Effect(ADD_REVERSE, op.op_id, edge_id)
    raise validation_failure("DIRECTION_TARGET_INVALID", opId=op.op_id, edgeId=edge_id)


def _effects(
    plain: PlainNetwork, ops: Iterable[DirectionOperation], twins: Mapping[str, str]
) -> list[_Effect]:
    edges = plain.edge_by_id()
    twin_ids = frozenset(twins.values())
    effects: list[_Effect] = []
    targets: dict[str, str] = {}
    for op in ops:
        if op.type not in DIRECTION_OP_TYPES:
            continue
        # one operation per canonical edge (RF-02): a second one is a defect of the caller
        if op.edge_id in targets:
            raise validation_failure("DIRECTION_TARGET_INVALID", opId=op.op_id, edgeId=op.edge_id)
        targets[op.edge_id] = op.op_id
        effect = _decide(op, edges, twins, twin_ids)
        if effect is not None:
            effects.append(effect)
    return effects


def _changed_edge_ids(effects: Sequence[_Effect], twins: Mapping[str, str]) -> dict[str, str]:
    """``{edge ID whose topology changes: opId}``."""
    changed: dict[str, str] = {}
    for effect in effects:
        if effect.action == REMOVE_TWIN:
            changed[twins[effect.edge_id]] = effect.op_id
        elif effect.action == REMOVE_CANONICAL:
            changed[effect.edge_id] = effect.op_id
        elif effect.action == REVERSE_LONE:
            changed[effect.edge_id] = effect.op_id
        elif effect.action == ADD_REVERSE:
            changed[reverse_edge_id(effect.edge_id)] = effect.op_id
    return changed


def affected_junctions(
    plain: PlainNetwork, ops: Iterable[DirectionOperation], twins: Mapping[str, str]
) -> dict[str, tuple[str, ...]]:
    """``{end junction of a topology-changing direction operation: opIds}`` (SL-8).

    Used by the signal conflict check: a ``SET_SIGNAL_PHASE`` on such a junction cannot be
    honoured because netconvert regenerates its program.
    """
    edges = plain.edge_by_id()
    result: dict[str, set[str]] = {}
    for effect in _effects(plain, ops, twins):
        edge = edges[effect.edge_id]
        for junction in (edge.from_node, edge.to_node):
            result.setdefault(junction, set()).add(effect.op_id)
    return {junction: tuple(sorted(op_ids)) for junction, op_ids in sorted(result.items())}


# --- applying ----------------------------------------------------------------------------


def _without_lane_shapes(edge: PlainEdge) -> PlainEdge:
    """Lane shapes are derived data: netconvert recomputes them from the edge shape and
    ``spreadType``. A kept lane shape would pin the old geometry."""
    children = tuple(
        child.without_attr("shape") if isinstance(child, PlainLane) else child
        for child in edge.children
    )
    return replace(edge, children=children)


def _reversed_copy(edge: PlainEdge, new_id: str, spread: str | None) -> PlainEdge:
    """``edge`` running the other way: swapped ``from``/``to``, reversed ``shape``."""
    attrs: list[tuple[str, str]] = []
    for key, value in edge.attrs:
        if key == "id":
            attrs.append((key, new_id))
        elif key == "from":
            attrs.append((key, edge.to_node))
        elif key == "to":
            attrs.append((key, edge.from_node))
        elif key == "shape":
            attrs.append((key, reverse_shape(value)))
        else:
            attrs.append((key, value))
    out = replace(edge, attrs=tuple(attrs))
    if spread is not None:
        out = out.with_attr("spreadType", spread)
    return _without_lane_shapes(out)


def apply_direction_ops(
    plain: PlainNetwork, ops: Iterable[DirectionOperation], twins: Mapping[str, str]
) -> tuple[PlainNetwork, list[IdChange]]:
    """Apply the direction operations; pure. Returns the new network and the id-map entries.

    For every edge whose topology changed, the ``<connection>`` and ``<crossing>`` elements at
    both end junctions are deleted so netconvert computes default connections there, and the
    ``<tlLogic>`` of a signalized end junction is deleted with the ``tl``/``linkIndex``
    connections that belong to it (the junction keeps ``type="traffic_light"``): netconvert
    regenerates its default program (SL-8). Raises ``RunnerFailure`` (exit 3,
    ``DIRECTION_TARGET_INVALID``) for the three rejected cases.
    """
    ops = list(ops)
    effects = _effects(plain, ops, twins)
    if not effects:
        return plain, []
    edges = plain.edge_by_id()
    changed = _changed_edge_ids(effects, twins)  # edge IDs removed, reversed or added

    removed: set[str] = set()
    replaced: dict[str, PlainEdge] = {}
    inserted_after: dict[str, PlainEdge] = {}
    changes: list[IdChange] = []
    junctions: dict[str, set[str]] = {}

    for effect in effects:
        target = edges[effect.edge_id]
        for junction in (target.from_node, target.to_node):
            junctions.setdefault(junction, set()).add(effect.op_id)
        if effect.action == REMOVE_TWIN:
            twin_id = twins[effect.edge_id]
            removed.add(twin_id)
            changes.append(IdChange("EDGE", twin_id, "REMOVED", (effect.op_id,)))
        elif effect.action == REMOVE_CANONICAL:
            removed.add(effect.edge_id)
            changes.append(IdChange("EDGE", effect.edge_id, "REMOVED", (effect.op_id,)))
        elif effect.action == REVERSE_LONE:
            replaced[effect.edge_id] = _reversed_copy(target, target.id, None)
            changes.append(IdChange("EDGE", effect.edge_id, "REVERSED", (effect.op_id,)))
        else:  # ADD_REVERSE
            new_id = reverse_edge_id(effect.edge_id)
            replaced[effect.edge_id] = _without_lane_shapes(target.with_attr("spreadType", "right"))
            inserted_after[effect.edge_id] = _reversed_copy(target, new_id, "right")
            changes.append(IdChange("EDGE", new_id, "ADDED", (effect.op_id,)))

    new_edges: list[PlainEdge] = []
    for edge in plain.edges:
        if edge.id in removed:
            continue
        new_edges.append(replaced.get(edge.id, edge))
        if edge.id in inserted_after:
            new_edges.append(inserted_after[edge.id])

    affected = set(junctions)
    end_node_of = {edge.id: edge.to_node for edge in plain.edges}
    gone_or_new = removed | set(changed)

    def keep_connection(connection: PlainConnection) -> bool:
        if connection.from_edge in gone_or_new or connection.to_edge in gone_or_new:
            return False
        return end_node_of.get(connection.from_edge) not in affected

    def keep_crossing(crossing: PlainCrossing) -> bool:
        return crossing.node not in affected

    # Signalized end junctions lose their program; its tl-connections go with it.
    nodes = plain.node_by_id()
    regenerated: dict[str, set[str]] = {}
    for junction, op_ids in junctions.items():
        node = nodes.get(junction)
        tl_id = node.tl_id if node is not None else None
        if tl_id is not None:
            regenerated.setdefault(tl_id, set()).update(op_ids)

    tl_logics: tuple[PlainTlLogic, ...] = tuple(
        tl for tl in plain.tl_logics if tl.id not in regenerated
    )
    tl_connections = tuple(
        c for c in plain.tl_connections if c.get("tl") not in regenerated and keep_connection(c)
    )
    roundabouts: tuple[PlainRoundabout, ...] = tuple(
        r for r in plain.roundabouts if not set(r.edge_ids) & gone_or_new
    )
    for tl_id, op_ids in sorted(regenerated.items()):
        changes.append(IdChange("TLS_PROGRAM", tl_id, "REGENERATED", tuple(sorted(op_ids))))

    result = replace(
        plain,
        edges=tuple(new_edges),
        connections=tuple(c for c in plain.connections if keep_connection(c)),
        crossings=tuple(c for c in plain.crossings if keep_crossing(c)),
        tl_logics=tl_logics,
        tl_connections=tl_connections,
        roundabouts=roundabouts,
    )
    changes.sort(key=lambda c: (c.kind, c.id, c.change))
    return result, changes
