"""The Reference_Checker (Requirement 3; design "network/reference-checker.ts").

The Python twin of ``src/network/reference-checker.ts``: a pure function that resolves the
targets of a patch set's operations against the ``NetworkIdIndex`` of one network revision,
so an operation can only name an element that exists in that exact revision. Shared by the
2D editor, the approval endpoint and the planning agent (G1).

It is NOT a schema: the ``PatchSet`` schema already rejects a malformed document (3.1,
RF-01, RF-02). This function assumes a parsed, schema-valid patch set and index and answers
only the cross-document question "does every target exist in this revision?".

Behaviour, matching the TS twin exactly so the two return identical error lists (the 3.6
parity property):

- On a revision mismatch it returns exactly one ``NETWORK_REVISION_MISMATCH`` error and no
  per-operation results (3.3).
- Otherwise it walks the operations in order and, within one operation, in field order
  (design), emitting one ``UNKNOWN_REFERENCE`` per unresolved target with the operation's
  ``opId``, the unresolved ID and the JSON Pointer ``path`` of the field (3.4).
- When every target resolves, the error list is empty (3.5).

``patch_set``, ``index`` and the operations may be parsed models (snake_case attributes) or
wire-name mappings, so a caller does not have to parse first. Pure: no I/O, no clock, no
environment access.
"""

from collections.abc import Mapping

type Operation = Mapping[str, object]


class ReferenceError:
    """A reference resolution error (Requirement 3); the twin of the TS ``ReferenceError``.

    Either the patch set targets the wrong network revision
    (``code == "NETWORK_REVISION_MISMATCH"`` with ``expected`` and ``actual``), or one
    operation names an ID absent from the index (``code == "UNKNOWN_REFERENCE"`` with
    ``op_id``, ``path`` and ``unresolved_id``). Fields that do not apply to a variant are
    ``None``. A plain value object (no external imports) so this module stays free of any
    clock or environment module.
    """

    __slots__ = ("code", "expected", "actual", "op_id", "path", "unresolved_id")

    def __init__(
        self,
        code: str,
        *,
        expected: str | None = None,
        actual: str | None = None,
        op_id: str | None = None,
        path: str | None = None,
        unresolved_id: str | None = None,
    ) -> None:
        self.code = code
        self.expected = expected
        self.actual = actual
        self.op_id = op_id
        self.path = path
        self.unresolved_id = unresolved_id

    def _key(self) -> tuple[object, ...]:
        return (self.code, self.expected, self.actual, self.op_id, self.path, self.unresolved_id)

    def __eq__(self, other: object) -> bool:
        return isinstance(other, ReferenceError) and other._key() == self._key()

    def __hash__(self) -> int:
        return hash(self._key())

    def __repr__(self) -> str:
        if self.code == "NETWORK_REVISION_MISMATCH":
            return (
                f"ReferenceError(code={self.code!r}, expected={self.expected!r}, "
                f"actual={self.actual!r})"
            )
        return (
            f"ReferenceError(code={self.code!r}, op_id={self.op_id!r}, path={self.path!r}, "
            f"unresolved_id={self.unresolved_id!r})"
        )


def _field(obj: object, wire: str, snake: str) -> object:
    """Reads a field by its Wire_Name from a mapping, or by its snake_case model attribute.

    So the checker works on both a parsed model and a plain wire-name mapping without
    importing the models module.
    """
    if isinstance(obj, Mapping):
        return obj[wire]
    return getattr(obj, snake)


def _operation_pointer(index: int, *segments: object) -> str:
    """JSON Pointer of a field of operation ``index``, with later segments appended."""
    tail = "/".join(str(segment) for segment in segments)
    return f"/operations/{index}/{tail}"


def _check_operation(
    operation: Operation,
    index: int,
    edge_ids: frozenset[object],
    phase_ids_by_junction: Mapping[object, frozenset[object]],
    transit_stop_ids: frozenset[object],
    transit_route_ids: frozenset[object],
    junction_ids: frozenset[object],
    errors: list[ReferenceError],
) -> None:
    """Resolves one operation's targets, appending one ``UNKNOWN_REFERENCE`` per unresolved
    target in field order (design); mirrors the TS ``checkOperation``."""
    op_type = _field(operation, "type", "type")
    op_id = _field(operation, "opId", "op_id")

    if op_type in ("REVERSE_DIRECTION", "SET_EDGE_DIRECTION"):
        edge_id = _field(operation, "edgeId", "edge_id")
        if edge_id not in edge_ids:
            errors.append(
                ReferenceError(
                    "UNKNOWN_REFERENCE",
                    op_id=op_id,  # type: ignore[arg-type]
                    path=_operation_pointer(index, "edgeId"),
                    unresolved_id=edge_id,  # type: ignore[arg-type]
                )
            )
        return

    if op_type == "SET_SIGNAL_PHASE":
        junction_id = _field(operation, "junctionId", "junction_id")
        phase_ids = phase_ids_by_junction.get(junction_id)
        if phase_ids is None:
            # The junction is not a signalized junction of this revision (it may not exist at
            # all, or exist without a signal). Report the junction and do not check the phase:
            # there is no phase list to resolve it against.
            errors.append(
                ReferenceError(
                    "UNKNOWN_REFERENCE",
                    op_id=op_id,  # type: ignore[arg-type]
                    path=_operation_pointer(index, "junctionId"),
                    unresolved_id=junction_id,  # type: ignore[arg-type]
                )
            )
            return
        phase_id = _field(operation, "phaseId", "phase_id")
        if phase_id not in phase_ids:
            errors.append(
                ReferenceError(
                    "UNKNOWN_REFERENCE",
                    op_id=op_id,  # type: ignore[arg-type]
                    path=_operation_pointer(index, "phaseId"),
                    unresolved_id=phase_id,  # type: ignore[arg-type]
                )
            )
        return

    if op_type == "UPSERT_TRANSIT_ROUTE":
        # Upsert: ``routeId`` may be new, so only the stops are resolved, in order.
        stop_ids = _field(operation, "stopIds", "stop_ids")
        for stop_index, stop_id in enumerate(stop_ids):  # type: ignore[arg-type]
            if stop_id not in transit_stop_ids:
                errors.append(
                    ReferenceError(
                        "UNKNOWN_REFERENCE",
                        op_id=op_id,  # type: ignore[arg-type]
                        path=_operation_pointer(index, "stopIds", stop_index),
                        unresolved_id=stop_id,
                    )
                )
        return

    if op_type == "REMOVE_TRANSIT_ROUTE":
        route_id = _field(operation, "routeId", "route_id")
        if route_id not in transit_route_ids:
            errors.append(
                ReferenceError(
                    "UNKNOWN_REFERENCE",
                    op_id=op_id,  # type: ignore[arg-type]
                    path=_operation_pointer(index, "routeId"),
                    unresolved_id=route_id,  # type: ignore[arg-type]
                )
            )
        return

    if op_type in ("ADD_TRAFFIC_SIGNAL", "REMOVE_TRAFFIC_SIGNAL"):
        junction_id = _field(operation, "junctionId", "junction_id")
        # ADD: the junction must exist (whether it already has a signal is a scenario-engine
        # rule, DC-54). REMOVE: the junction must be signalized.
        known = junction_ids if op_type == "ADD_TRAFFIC_SIGNAL" else phase_ids_by_junction
        if junction_id not in known:
            errors.append(
                ReferenceError(
                    "UNKNOWN_REFERENCE",
                    op_id=op_id,  # type: ignore[arg-type]
                    path=_operation_pointer(index, "junctionId"),
                    unresolved_id=junction_id,  # type: ignore[arg-type]
                )
            )
        return
    # Exhaustive: every member of the operation union is handled above. An unknown type is a
    # programmer error; the message names no value, mirroring the TS ``TypeError``.
    raise ValueError("unknown operation type")


def check_patch_set_references(patch_set: object, index: object) -> list[ReferenceError]:
    """Resolves every operation target of ``patch_set`` against ``index`` (Requirement 3).

    When the patch set's ``baseNetworkRevisionId`` differs from the index's
    ``networkRevisionId``, the result is a single ``NETWORK_REVISION_MISMATCH`` with
    ``expected`` set to the index's revision and ``actual`` set to the patch set's base
    revision, and no per-operation results (3.3). Otherwise the operations are walked in
    order and each unresolved target produces one ``UNKNOWN_REFERENCE`` with the ``opId``,
    the unresolved ID and the JSON Pointer ``path`` of the field (3.4). An empty list means
    every target resolves (3.5).

    ``patch_set``, ``index`` and the operations may be parsed models or wire-name mappings.
    Pure: no I/O, no clock, no environment.
    """
    base_network_revision_id = _field(
        patch_set, "baseNetworkRevisionId", "base_network_revision_id"
    )
    network_revision_id = _field(index, "networkRevisionId", "network_revision_id")
    if base_network_revision_id != network_revision_id:
        return [
            ReferenceError(
                "NETWORK_REVISION_MISMATCH",
                expected=network_revision_id,  # type: ignore[arg-type]
                actual=base_network_revision_id,  # type: ignore[arg-type]
            )
        ]

    edge_ids = frozenset(_field(index, "edgeIds", "edge_ids"))  # type: ignore[arg-type]
    phase_ids_by_junction: dict[object, frozenset[object]] = {
        _field(signal, "junctionId", "junction_id"): frozenset(
            _field(signal, "phaseIds", "phase_ids")  # type: ignore[arg-type]
        )
        for signal in _field(index, "signalizedJunctionIds", "signalized_junction_ids")  # type: ignore[attr-defined]
    }
    transit_stop_ids = frozenset(_field(index, "transitStopIds", "transit_stop_ids"))  # type: ignore[arg-type]
    transit_route_ids = frozenset(_field(index, "transitRouteIds", "transit_route_ids"))  # type: ignore[arg-type]

    junction_ids = frozenset(_field(index, "junctionIds", "junction_ids"))  # type: ignore[arg-type]
    operations = _field(patch_set, "operations", "operations")
    errors: list[ReferenceError] = []
    for operation_index, operation in enumerate(operations):  # type: ignore[arg-type]
        _check_operation(
            operation,
            operation_index,
            edge_ids,
            phase_ids_by_junction,
            transit_stop_ids,
            transit_route_ids,
            junction_ids,
            errors,
        )
    return errors
