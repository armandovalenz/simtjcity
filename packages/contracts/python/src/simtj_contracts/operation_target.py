"""Operation target key and candidate merge (Requirement 25; design RF-02).

The Python twin of ``src/scenario/operation-target.ts``: two pure functions shared by the
approval endpoint, the 2D editor and the planning agent (G1).

- ``operation_target_key(operation)``: the string naming what an operation changes — the
  edge, the junction signal phase, or the transit route (25.1). The parts are joined by
  U+0000. An operation whose ``type`` is not one of the seven known types raises
  ``ValueError`` WITHOUT including the operation in the message (so a rejected value never
  leaks), mirroring the TS ``TypeError``.
- ``merge_candidate_operations(source_operations, candidate_operations)``: the source
  operations whose target key is absent from the candidate operations, in source order,
  followed by every candidate operation in candidate order (25.3). Each operation is kept
  unchanged, including its ``opId`` (25.4); the result is a new list referencing the same
  objects.

An operation here is a mapping with a wire-name ``type`` and the wire-name target fields
(``edgeId``, ``junctionId``, ``phaseId``, ``routeId``), matching the JSON shape the editor
and the planning agent exchange. No I/O, clock or environment access (25.4).
"""

from collections.abc import Mapping, Sequence

# The character joining the parts of an Operation_Target_Key: U+0000 (25.1).
OPERATION_TARGET_KEY_SEPARATOR = "\u0000"

type Operation = Mapping[str, object]


def operation_target_key(operation: Operation) -> str:
    """The Operation_Target_Key of one operation (25.1).

    - ``REVERSE_DIRECTION``, ``SET_EDGE_DIRECTION`` → ``edge`` + ``edgeId``
    - ``SET_SIGNAL_PHASE`` → ``signal`` + ``junctionId`` + ``phaseId``
    - ``UPSERT_TRANSIT_ROUTE``, ``REMOVE_TRANSIT_ROUTE`` → ``route`` + ``routeId``
    - ``ADD_TRAFFIC_SIGNAL``, ``REMOVE_TRAFFIC_SIGNAL`` → ``signalProgram`` + ``junctionId`` (DC-54)

    The parts are joined by U+0000, which cannot appear in a SUMO ID, so the join is
    unambiguous. An unknown ``type`` raises ``ValueError`` whose message names no value.
    """
    sep = OPERATION_TARGET_KEY_SEPARATOR
    op_type = operation["type"]
    if op_type in ("REVERSE_DIRECTION", "SET_EDGE_DIRECTION"):
        return f"edge{sep}{operation['edgeId']}"
    if op_type == "SET_SIGNAL_PHASE":
        return f"signal{sep}{operation['junctionId']}{sep}{operation['phaseId']}"
    if op_type in ("UPSERT_TRANSIT_ROUTE", "REMOVE_TRANSIT_ROUTE"):
        return f"route{sep}{operation['routeId']}"
    if op_type in ("ADD_TRAFFIC_SIGNAL", "REMOVE_TRAFFIC_SIGNAL"):
        return f"signalProgram{sep}{operation['junctionId']}"
    raise ValueError("unknown operation type")


def merge_candidate_operations(
    source_operations: Sequence[Operation],
    candidate_operations: Sequence[Operation],
) -> list[Operation]:
    """Merges an approved candidate's operations into a source version's operations (25.3).

    Returns the source operations whose Operation_Target_Key is absent from the candidate
    operations, in source order, followed by every candidate operation in candidate order.
    Each operation is returned unchanged, including its ``opId`` (25.4); the result is a new
    list referencing the same objects.

    Pure: no I/O, no clock, no environment (25.4). The result may still be rejected by the
    ``PatchSet`` schema when it exceeds ``MAX_OPERATIONS_PER_PATCH_SET`` or repeats an
    ``opId`` (25.5), which is the caller's concern.
    """
    candidate_keys = {operation_target_key(op) for op in candidate_operations}
    kept = [op for op in source_operations if operation_target_key(op) not in candidate_keys]
    return [*kept, *candidate_operations]
