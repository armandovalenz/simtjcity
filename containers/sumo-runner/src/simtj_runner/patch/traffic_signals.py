"""``ADD_TRAFFIC_SIGNAL`` and ``REMOVE_TRAFFIC_SIGNAL`` on netconvert's plain XML (SL-12 to SL-15).
Both operations change the junction type, so the network is rebuilt like for a direction change
(netconvert never interprets the operation itself; it only rebuilds from edited plain files).
- ``ADD``: the node becomes ``traffic_light`` and has no ``tlLogic``. The rebuild runs with the
  same options as every other rebuild (``REBUILD_OPTIONS``), which do not set ``--tls.*``
  program options, exactly like network prep (geoprep), so netconvert generates the same
  default program (``tls.default-type`` static, default cycle) that prep would have produced.
- ``REMOVE``: the node loses ``type`` (and the ``tl*`` attributes), so netconvert infers the
  non-signal type (priority, right-before-left) from the edges as it does for any unsignalized
  node. The ``tlLogic`` and the ``tl`` connections of the junction are dropped.
  A junction of a joined signal (several nodes share one ``tlLogic``) is removed the same way,
  and the program of the REMAINING member nodes is regenerated (SL-14): the shared ``tlLogic``
  and every ``tl`` connection of that ``tl`` ID are dropped, and the ``linkIndex`` attributes of
  the remaining nodes' connections are stripped, so netconvert builds a new default program for
  the links that are still controlled. The remaining nodes stay ``traffic_light`` with the same
  ``tl`` ID (also when only one is left), so the TLS ID, ``phase-<i>`` resolution (SL-11) and the
  program ID rule (SL-16) do not change. A ``SET_SIGNAL_PHASE`` on a remaining member is a
  ``SIGNAL_CONFLICT/CLUSTER`` (its phases no longer exist as they were).
Pure: plain files in, plain files out. Violations raise ``RunnerFailure`` (exit 3).
"""

from __future__ import annotations

import xml.etree.ElementTree as ET  # noqa: S405 - reading SUMO's own network output
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, Final

from simtj_runner.errors import validation_failure
from simtj_runner.patch.direction import IdChange
from simtj_runner.patch.plain import (
    PlainNetwork,
    PlainNode,
    PlainTlLogic,
    elem_from_xml,
)

ADD_OP: Final[str] = "ADD_TRAFFIC_SIGNAL"
REMOVE_OP: Final[str] = "REMOVE_TRAFFIC_SIGNAL"
SIGNAL_TOPOLOGY_OP_TYPES: Final[frozenset[str]] = frozenset({ADD_OP, REMOVE_OP})
_TL_NODE_ATTRS: Final[tuple[str, ...]] = ("type", "tl", "tlType", "tlLayout", "controlledInner")
_TL_CONNECTION_ATTRS: Final[tuple[str, ...]] = ("tl", "linkIndex", "linkIndex2")


@dataclass(frozen=True)
class SignalTopologyResult:
    plain: PlainNetwork
    changes: list[IdChange]
    added: frozenset[str]  # junctions that must carry a generated program after the rebuild
    removed: frozenset[str]  # junctions that must carry no signal after the rebuild
    # ``{tl id: remaining member junctions}`` of joined signals that lose a member (SL-14); each
    # must stay signalized and carry a (regenerated) program with that ``tl`` ID.
    regenerated: Mapping[str, frozenset[str]] = field(default_factory=dict)


def _signalized(node: PlainNode) -> bool:
    return node.tl_id is not None


def _is_joined(node: PlainNode, nodes: Iterable[PlainNode]) -> bool:
    tl_id = node.tl_id
    if tl_id is None:
        return False
    return tl_id != node.id or sum(1 for other in nodes if other.tl_id == tl_id) > 1


def check_signal_topology_ops(plain: PlainNetwork, ops: Sequence[Any]) -> None:
    """Validate against the base network; raises exit 3 naming the ``opId``."""
    nodes = plain.node_by_id()
    seen: dict[str, str] = {}
    for op in ops:
        node = nodes.get(op.junction_id)
        if node is None:
            raise validation_failure(
                "SIGNAL_TARGET_INVALID", opId=op.op_id, junctionId=op.junction_id
            )
        other = seen.get(op.junction_id)
        if other is not None:  # RF-02 forbids it; a caller that skipped validation is rejected
            raise validation_failure(
                "SIGNAL_CONFLICT/TOPOLOGY",
                opId=op.op_id,
                otherOpId=other,
                junctionId=op.junction_id,
            )
        seen[op.junction_id] = op.op_id
        if op.type == ADD_OP and _signalized(node):
            raise validation_failure(
                "SIGNAL_TARGET_INVALID", opId=op.op_id, junctionId=op.junction_id
            )
        if op.type == REMOVE_OP:
            if not _signalized(node):
                raise validation_failure(
                    "SIGNAL_TARGET_INVALID", opId=op.op_id, junctionId=op.junction_id
                )


def check_phase_conflicts(
    topology_ops: Iterable[Any], phase_ops: Iterable[Any], plain: PlainNetwork | None = None
) -> None:
    """A ``SET_SIGNAL_PHASE`` on a junction a ``REMOVE_TRAFFIC_SIGNAL`` removes: exit 3
    ``SIGNAL_CONFLICT`` naming both ``opId``s. With ``plain`` (the base network), a phase
    operation on a REMAINING member of a joined signal that loses a member is rejected the same
    way (``SIGNAL_CONFLICT/CLUSTER``, SL-14): its program is regenerated, so the phase ID and
    duration the author saw no longer apply."""
    topology_ops = list(topology_ops)
    removed = {op.junction_id: op.op_id for op in topology_ops if op.type == REMOVE_OP}
    cluster_cause: dict[str, str] = {}
    if plain is not None:
        nodes = plain.node_by_id()
        by_tl: dict[str, str] = {}
        for op in topology_ops:
            node = nodes.get(op.junction_id)
            if op.type == REMOVE_OP and node is not None and node.tl_id is not None:
                by_tl.setdefault(node.tl_id, op.op_id)
        for node in plain.nodes:
            if node.tl_id in by_tl and node.id not in removed:
                cluster_cause[node.id] = by_tl[node.tl_id]
    for op in phase_ops:
        other = removed.get(op.junction_id)
        if other is not None:
            raise validation_failure(
                "SIGNAL_CONFLICT/REMOVED",
                opId=op.op_id,
                otherOpId=other,
                junctionId=op.junction_id,
            )
        cause = cluster_cause.get(op.junction_id)
        if cause is not None:
            raise validation_failure(
                "SIGNAL_CONFLICT/CLUSTER",
                opId=op.op_id,
                otherOpId=cause,
                junctionId=op.junction_id,
            )


def apply_signal_topology_ops(plain: PlainNetwork, ops: Sequence[Any]) -> SignalTopologyResult:
    """Apply the operations; pure. ``ops`` are the ADD and REMOVE operations only."""
    check_signal_topology_ops(plain, ops)
    by_junction = {op.junction_id: op for op in ops}
    node_of = plain.node_by_id()
    end_node = {edge.id: edge.to_node for edge in plain.edges}
    removed_ops: dict[str, list[str]] = {}  # tl id -> opIds of the removals in that signal
    removed_at: dict[str, str] = {}  # removed junction -> its tl id
    for op in ops:
        if op.type == REMOVE_OP:
            tl_id = node_of[op.junction_id].tl_id or op.junction_id
            removed_ops.setdefault(tl_id, []).append(op.op_id)
            removed_at[op.junction_id] = tl_id
    remaining: dict[str, frozenset[str]] = {}  # joined signals that keep at least one member
    for tl_id in removed_ops:
        members = frozenset(
            n.id for n in plain.nodes if n.tl_id == tl_id and n.id not in removed_at
        )
        if members:
            remaining[tl_id] = members
    changes: list[IdChange] = []
    nodes: list[PlainNode] = []
    for node in plain.nodes:
        op = by_junction.get(node.id)
        if op is None:
            nodes.append(node)
        elif op.type == ADD_OP:
            nodes.append(node.with_attr("type", "traffic_light"))
            changes.append(IdChange("TLS_PROGRAM", node.id, "ADDED", (op.op_id,)))
        else:
            stripped = node
            for name in _TL_NODE_ATTRS:
                stripped = stripped.without_attr(name)
            nodes.append(stripped)
            tl_id = removed_at[node.id]
            if tl_id in remaining and tl_id != node.id:
                # The shared program is not removed, only regenerated (reported below); the
                # junction's own signal is.
                changes.append(IdChange("TLS_PROGRAM", node.id, "REMOVED", (op.op_id,)))
            elif tl_id in remaining:
                # The removed node's ID is the TLS ID the others keep: both entries share the ID.
                changes.append(IdChange("TLS_PROGRAM", node.id, "REMOVED", (op.op_id,)))
            else:
                changes.append(IdChange("TLS_PROGRAM", tl_id, "REMOVED", (op.op_id,)))
    for tl_id in remaining:
        changes.append(
            IdChange("TLS_PROGRAM", tl_id, "REGENERATED", tuple(sorted(removed_ops[tl_id])))
        )
    dropped_tl = frozenset(removed_ops)  # every program of an affected signal is dropped

    def fix_connection(connection: Any) -> Any:
        tl = connection.get("tl")
        if tl not in dropped_tl:
            return connection
        at = end_node.get(connection.from_edge)
        if at in removed_at or tl not in remaining:
            for name in _TL_CONNECTION_ATTRS:
                connection = connection.without_attr(name)
            return connection
        # A remaining member: netconvert assigns new link indices for the new program.
        return connection.without_attr("linkIndex").without_attr("linkIndex2")

    result = replace(
        plain,
        nodes=tuple(nodes),
        connections=tuple(fix_connection(c) for c in plain.connections),
        tl_logics=tuple(t for t in plain.tl_logics if t.id not in dropped_tl),
        tl_connections=tuple(c for c in plain.tl_connections if c.get("tl") not in dropped_tl),
    )
    changes.sort(key=lambda c: (c.kind, c.id, c.change))
    return SignalTopologyResult(
        result,
        changes,
        frozenset(op.junction_id for op in ops if op.type == ADD_OP),
        frozenset(op.junction_id for op in ops if op.type == REMOVE_OP),
        remaining,
    )


def read_generated_programs(net_path: Path, junctions: Iterable[str]) -> list[PlainTlLogic]:
    """The ``tlLogic`` elements netconvert generated for ``junctions`` in a rebuilt network."""
    wanted = set(junctions)
    found: list[PlainTlLogic] = []
    for _event, element in ET.iterparse(net_path, events=("end",)):  # noqa: S314
        if element.tag == "tlLogic" and element.attrib.get("id") in wanted:
            built = elem_from_xml(element)
            assert isinstance(built, PlainTlLogic)
            found.append(built)
        if element.tag in {"tlLogic", "edge", "junction", "connection"}:
            element.clear()
    return found


def signal_state_problems(
    signalized: frozenset[str],
    program_ids: frozenset[str],
    added: frozenset[str],
    removed: frozenset[str],
    regenerated: Mapping[str, frozenset[str]] | None = None,
) -> Mapping[str, str]:
    """``{junction: reason}`` for a rebuilt network that does not match the operations.

    ``regenerated`` is ``{tl id: remaining members}`` of joined signals that lost a member: the
    TLS ID stays a program ID, so a removed junction is only checked against programs that are
    not one of these, and every remaining member must still be signalized with that program.
    """
    regenerated = regenerated or {}
    problems: dict[str, str] = {}
    for junction in sorted(added):
        if junction not in signalized or junction not in program_ids:
            problems[junction] = "ADD"
    for junction in sorted(removed):
        if junction in signalized or (junction in program_ids and junction not in regenerated):
            problems[junction] = "REMOVE"
    for tl_id, members in sorted(regenerated.items()):
        for junction in sorted(members):
            if junction not in signalized or tl_id not in program_ids:
                problems[junction] = "REGENERATE"
    return problems
