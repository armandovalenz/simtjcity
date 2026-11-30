"""Signal programs for ``SET_SIGNAL_PHASE`` (design "Signals", task 13.5).

``build_tls_program`` copies the base program of a junction under ``programID="simtj"`` and
changes only the targeted phases. The programs go into ``tls.add.xml``, which SUMO loads as an
additional file; the network is not rebuilt for them. ``phaseId`` is the zero-based index, as a
``phase-<i>`` where ``i`` is the zero-based index of the phase in the base program whose ``id``
is the junction's ``tl`` (or the junction ID), as geoprep names them (SL-11).
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import replace
from typing import Final, Protocol

from simtj_runner.errors import validation_failure
from simtj_runner.patch.plain import (
    Elem,
    PlainNetwork,
    PlainPhase,
    PlainTlLogic,
    write_xml_file,
)

PROGRAM_ID: Final[str] = "simtj"
# ``phase-<i>``: ASCII digits, no leading zeros except "0" (SL-11).
_PHASE_ID: Final = re.compile(r"phase-(0|[1-9][0-9]*)", re.ASCII)


class SignalOperation(Protocol):
    """The fields of the contract ``SET_SIGNAL_PHASE`` operation."""

    @property
    def op_id(self) -> str: ...
    @property
    def junction_id(self) -> str: ...
    @property
    def phase_id(self) -> str: ...
    @property
    def duration_seconds(self) -> int: ...


def _phase_index(op: SignalOperation, phase_count: int) -> int:
    match = _PHASE_ID.fullmatch(op.phase_id)
    if match is None or int(match.group(1)) >= phase_count:
        raise validation_failure("SIGNAL_TARGET_UNKNOWN", opId=op.op_id, junctionId=op.junction_id)
    return int(match.group(1))


def _retimed(phase: PlainPhase, seconds: int) -> PlainPhase:
    duration = str(seconds)
    out = phase.with_attr("duration", duration)
    for name in ("minDur", "maxDur"):
        if out.get(name) is not None:
            out = out.with_attr(name, duration)
    return out


def build_tls_program(base_tl: PlainTlLogic, ops: Sequence[SignalOperation]) -> PlainTlLogic:
    """The ``simtj`` program of one junction. Pure.

    ``ops`` are the ``SET_SIGNAL_PHASE`` operations of that junction. Every phase they do not
    name keeps its ``duration`` and ``state`` byte for byte.
    """
    if not ops:
        raise ValueError("no signal operations")
    junction = ops[0].junction_id
    phases = base_tl.phases
    targets: dict[int, int] = {}
    for op in ops:
        if op.junction_id != junction:
            raise ValueError("operations of one program must share a junction")
        index = _phase_index(op, len(phases))
        if index in targets:  # one operation per phase (RF-02)
            raise validation_failure(
                "SIGNAL_TARGET_UNKNOWN", opId=op.op_id, junctionId=op.junction_id
            )
        targets[index] = op.duration_seconds
    phase_iter = iter(range(len(phases)))
    children: list[Elem] = []
    for child in base_tl.children:
        if isinstance(child, PlainPhase):
            index = next(phase_iter)
            children.append(_retimed(child, targets[index]) if index in targets else child)
        else:
            children.append(child)
    program = base_tl.with_attr("id", junction).with_attr("programID", PROGRAM_ID)
    return replace(program, children=tuple(children))


def check_signal_conflicts(
    ops: Iterable[SignalOperation], regenerated: Mapping[str, Sequence[str]]
) -> None:
    """A ``SET_SIGNAL_PHASE`` on a junction a direction operation regenerates exits 3 with
    ``SIGNAL_CONFLICT`` naming both ``opId``s (SL-8)."""
    for op in ops:
        causes = regenerated.get(op.junction_id)
        if causes:
            raise validation_failure(
                "SIGNAL_CONFLICT",
                opId=op.op_id,
                otherOpId=causes[0],
                junctionId=op.junction_id,
            )


def tls_programs_for_ops(
    plain: PlainNetwork,
    ops: Iterable[SignalOperation],
    regenerated: Mapping[str, Sequence[str]] | None = None,
) -> list[PlainTlLogic]:
    """One ``simtj`` program per junction named by ``ops``, sorted by junction ID.

    The base program is the ``tlLogic`` whose ID is the junction's ``tl`` (or the junction ID).
    A junction without a program raises ``SIGNAL_TARGET_UNKNOWN``.
    """
    ops = list(ops)
    check_signal_conflicts(ops, regenerated or {})
    by_junction: dict[str, list[SignalOperation]] = {}
    for op in ops:
        by_junction.setdefault(op.junction_id, []).append(op)
    nodes = plain.node_by_id()
    programs_by_id = plain.tl_logic_by_id()
    result: list[PlainTlLogic] = []
    for junction in sorted(by_junction):
        node = nodes.get(junction)
        tl_id = (node.tl_id if node is not None else None) or junction
        base = programs_by_id.get(tl_id)
        if base is None:
            first = by_junction[junction][0]
            raise validation_failure("SIGNAL_TARGET_UNKNOWN", opId=first.op_id, junctionId=junction)
        result.append(build_tls_program(base, by_junction[junction]))
    return result


def write_tls_additional(programs: Sequence[PlainTlLogic]) -> bytes:
    """Canonical ``tls.add.xml``."""
    return write_xml_file("additional", list(programs))
