"""``candidate-id-map.json`` builder (design "candidate-id-map.json", requirement 3.6).

One entry per changed or generated ID, sorted by ``(kind, id)``. It is written for every run,
an empty ``changes`` list included, so a reader never has to guess whether the file is missing
or the patch set changed nothing. Pure.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence
from typing import Any

from simtj_contracts import CandidateIdMap, parse_contract
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_runner.patch.direction import IdChange

SCHEMA_VERSION = "1.0.0"


def transit_and_signal_changes(
    ops: Iterable[Any],
    base_route_ids: Collection[str],
    tl_by_junction: Mapping[str, str] | None = None,
) -> list[IdChange]:
    """ID-map entries of the signal and transit operations.

    ``SET_SIGNAL_PHASE`` gives a ``TLS_PROGRAM`` ``PROGRAM_ADDED`` entry per traffic light. Its
    ID is the TLS ID: the junction's ``tl`` for a joined signal (``tl_by_junction``, SL-16), the
    junction ID otherwise. An
    upsert gives ``ROUTE_REPLACED`` for a base route and ``ROUTE_ADDED`` otherwise; a removal
    of a base route gives ``ROUTE_REMOVED``. A removal of a route that does not exist
    removes nothing and has no entry (``validatePatchSet`` reports it before a run).
    """
    changes: list[IdChange] = []
    by_junction: dict[str, list[str]] = {}
    for op in ops:
        if op.type == "SET_SIGNAL_PHASE":
            tl_id = (tl_by_junction or {}).get(op.junction_id, op.junction_id)
            by_junction.setdefault(tl_id, []).append(op.op_id)
        elif op.type == "UPSERT_TRANSIT_ROUTE":
            change = "ROUTE_REPLACED" if op.route_id in base_route_ids else "ROUTE_ADDED"
            changes.append(IdChange("ROUTE", op.route_id, change, (op.op_id,)))
        elif op.type == "REMOVE_TRANSIT_ROUTE" and op.route_id in base_route_ids:
            changes.append(IdChange("ROUTE", op.route_id, "ROUTE_REMOVED", (op.op_id,)))
    for junction, op_ids in by_junction.items():
        changes.append(IdChange("TLS_PROGRAM", junction, "PROGRAM_ADDED", tuple(sorted(op_ids))))
    return changes


def merge_changes(changes: Iterable[IdChange]) -> list[IdChange]:
    """Entries with equal ``(kind, id, change)`` are merged (their ``opIds`` united); the result
    is sorted by ``(kind, id, change)`` with sorted, distinct ``opIds``."""
    merged: dict[tuple[str, str, str], set[str]] = {}
    for change in changes:
        merged.setdefault((change.kind, change.id, change.change), set()).update(change.op_ids)
    return [
        IdChange(kind, ident, change, tuple(sorted(op_ids)))
        for (kind, ident, change), op_ids in sorted(merged.items())
    ]


def build_candidate_id_map(
    *,
    run_id: str,
    network_revision_id: str,
    scenario_version_id: str,
    changes: Sequence[IdChange],
) -> Any:
    """The ``CandidateIdMap`` model, validated with ``parse_contract``."""
    document = {
        "schemaVersion": SCHEMA_VERSION,
        "runId": run_id,
        "networkRevisionId": network_revision_id,
        "scenarioVersionId": scenario_version_id,
        "changes": [
            {"kind": c.kind, "id": c.id, "change": c.change, "opIds": list(c.op_ids)}
            for c in merge_changes(changes)
        ],
    }
    result = parse_contract("CandidateIdMap", document)
    if not result.ok:
        raise ValueError("candidate id map does not satisfy its contract")
    assert isinstance(result.value, CandidateIdMap)
    return result.value


def candidate_id_map_bytes(model: Any) -> bytes:
    """``canonical_json(map) + "\\n"``."""
    return (canonical_json(to_wire(model)) + "\n").encode("utf-8")
