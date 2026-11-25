"""Evidence consistency between manifests and the comparison provenance (task 4.2, 8.10)."""

from typing import NamedTuple

from simtj_evaluation_agent.contracts import COMPARABILITY_FIELDS, canonical_json
from simtj_evaluation_agent.worker.bundle import EvidenceBundle

_SNAKE = {
    "networkRevisionId": "network_revision_id",
    "demandRevisionId": "demand_revision_id",
    "seed": "seed",
    "durationSeconds": "duration_seconds",
    "sumoVersion": "sumo_version",
}


class EvidenceMismatch(NamedTuple):
    run_id: str
    field: str


def check_evidence_consistency(bundle: EvidenceBundle) -> EvidenceMismatch | None:
    """The first difference between a manifest and its ``provenance`` entry, or ``None``.

    Compared per run: ``runId``, ``scenarioVersionId`` and the five Comparability_Fields. The set of
    manifest run IDs must also equal ``{baselineRunId} | comparisonRunIds``.
    """
    comparison = bundle.comparison
    expected_runs = {comparison.baseline_run_id, *comparison.comparison_run_ids}
    for entry in comparison.provenance:
        evidence = bundle.run_evidence(entry.run_id)
        if evidence is None or evidence.manifest is None:
            return EvidenceMismatch(entry.run_id, "runId")
        manifest = evidence.manifest
        if manifest.get("runId") != entry.run_id:
            return EvidenceMismatch(entry.run_id, "runId")
        if manifest.get("scenarioVersionId") != entry.scenario_version_id:
            return EvidenceMismatch(entry.run_id, "scenarioVersionId")
        for field in COMPARABILITY_FIELDS:
            if manifest.get(field) != getattr(entry, _SNAKE[field]):
                return EvidenceMismatch(entry.run_id, field)
    manifest_runs = {e.manifest.get("runId") for e in bundle.runs if e.manifest is not None}
    provenance_runs = {entry.run_id for entry in comparison.provenance}
    if manifest_runs != expected_runs or provenance_runs != expected_runs:
        extra = sorted((manifest_runs | provenance_runs) ^ expected_runs, key=str)
        return EvidenceMismatch(str(extra[0]) if extra else "", "runId")
    return None


def comparison_core_size(comparison: object) -> int:
    """Bytes of ``canonical_json({deltas, mismatches})``, the part no cap may shorten (8.8)."""
    from simtj_evaluation_agent.contracts import to_wire

    wire = to_wire(comparison)  # type: ignore[arg-type]
    core = {"deltas": wire.get("deltas", []), "mismatches": wire.get("mismatches", [])}
    return len(canonical_json(core).encode("utf-8"))
