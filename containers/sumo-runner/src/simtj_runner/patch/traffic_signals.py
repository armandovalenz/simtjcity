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
  A junction of a joined signal (several nodes share one ``tlLogic``) is rejected (SL-14).
Pure: plain files in, plain files out. Violations raise ``RunnerFailure`` (exit 3).
"""

from __future__ import annotations

import xml.etree.ElementTree as ET  # noqa: S405 - reading SUMO's own network output
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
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
            if _is_joined(node, plain.nodes):
                raise validation_failure(
                    "SIGNAL_CLUSTER_UNSUPPORTED", opId=op.op_id, junctionId=op.junction_id
                )


def check_phase_conflicts(topology_ops: Iterable[Any], phase_ops: Iterable[Any]) -> None:
    """A ``SET_SIGNAL_PHASE`` on a junction a ``REMOVE_TRAFFIC_SIGNAL`` removes: exit 3
    ``SIGNAL_CONFLICT`` naming both ``opId``s."""
    removed = {op.junction_id: op.op_id for op in topology_ops if op.type == REMOVE_OP}
    for op in phase_ops:
        other = removed.get(op.junction_id)
        if other is not None:
            raise validation_failure(
                "SIGNAL_CONFLICT/REMOVED",
                opId=op.op_id,
                otherOpId=other,
                junctionId=op.junction_id,
            )


def apply_signal_topology_ops(plain: PlainNetwork, ops: Sequence[Any]) -> SignalTopologyResult:
    """Apply the operations; pure. ``ops`` are the ADD and REMOVE operations only."""
    check_signal_topology_ops(plain, ops)
    by_junction = {op.junction_id: op for op in ops}
    removed_tl: dict[str, str] = {}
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
            tl_id = node.tl_id or node.id
            removed_tl[tl_id] = node.id
            stripped = node
            for name in _TL_NODE_ATTRS:
                stripped = stripped.without_attr(name)
            nodes.append(stripped)
            changes.append(IdChange("TLS_PROGRAM", tl_id, "REMOVED", (op.op_id,)))

    def drop_tl_attrs(connection: Any) -> Any:
        if connection.get("tl") not in removed_tl:
            return connection
        for name in _TL_CONNECTION_ATTRS:
            connection = connection.without_attr(name)
        return connection

    result = replace(
        plain,
        nodes=tuple(nodes),
        connections=tuple(drop_tl_attrs(c) for c in plain.connections),
        tl_logics=tuple(t for t in plain.tl_logics if t.id not in removed_tl),
        tl_connections=tuple(c for c in plain.tl_connections if c.get("tl") not in removed_tl),
    )
    changes.sort(key=lambda c: (c.kind, c.id, c.change))
    return SignalTopologyResult(
        result,
        changes,
        frozenset(op.junction_id for op in ops if op.type == ADD_OP),
        frozenset(op.junction_id for op in ops if op.type == REMOVE_OP),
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
) -> Mapping[str, str]:
    """``{junction: reason}`` for a rebuilt network that does not match the operations."""
    problems: dict[str, str] = {}
    for junction in sorted(added):
        if junction not in signalized or junction not in program_ids:
            problems[junction] = "ADD"
    for junction in sorted(removed):
        if junction in signalized or junction in program_ids:
            problems[junction] = "REMOVE"
    return problems
