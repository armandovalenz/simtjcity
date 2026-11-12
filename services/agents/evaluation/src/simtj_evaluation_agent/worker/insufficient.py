"""The pure Insufficient_Data_Check (task 4.1, Requirement 6).

It runs before any ``InvokeAgentRuntime`` call. A run is listed once with the first run-level
reason that matches. ``METRIC_MISSING`` entries are added per candidate and missing D-02 metric,
only for a comparable result and only for a candidate with no run-level reason.
"""

import hashlib
from typing import Any

from simtj_evaluation_agent.contracts import D02_METRICS, InsufficientRun, parse_contract
from simtj_evaluation_agent.worker.bundle import EvidenceBundle, RunEvidence


def _entry(run_id: str, reason: str, status: str | None = None, metric: str | None = None):
    wire: dict[str, Any] = {"runId": run_id, "reason": reason}
    if status is not None:
        wire["status"] = status
    if metric is not None:
        wire["metric"] = metric
    return InsufficientRun.model_validate(wire)


def _metrics_checksum_ok(manifest: dict[str, Any], metrics_bytes: bytes | None) -> bool:
    key = manifest.get("metricsKey")
    if metrics_bytes is None or key is None:
        return False
    expected = next(
        (e["checksum"] for e in manifest.get("artifactChecksums", []) if e.get("s3Key") == key),
        None,
    )
    return expected == f"sha256:{hashlib.sha256(metrics_bytes).hexdigest()}"


def _run_reason(evidence: RunEvidence) -> InsufficientRun | None:
    run_id = evidence.run_id
    if evidence.status is not None and evidence.status != "SUCCEEDED":
        return _entry(run_id, "RUN_NOT_SUCCEEDED", status=evidence.status)
    if evidence.results_kind == "CONFLICT":
        return _entry(run_id, "RUN_NOT_SUCCEEDED", status=evidence.status)
    if evidence.results_kind == "NOT_FOUND":
        return _entry(run_id, "MANIFEST_MISSING")
    if evidence.results_kind == "CHECKSUM_FAILURE" or evidence.manifest is None:
        return _entry(run_id, "MANIFEST_INVALID")
    if not parse_contract("ResultManifest", evidence.manifest).ok:
        return _entry(run_id, "MANIFEST_INVALID")
    manifest_status = evidence.manifest.get("status")
    if manifest_status != "SUCCEEDED":
        return _entry(run_id, "RUN_NOT_SUCCEEDED", status=manifest_status)
    if not _metrics_checksum_ok(evidence.manifest, evidence.metrics_bytes):
        return _entry(run_id, "MANIFEST_INVALID")
    return None


def insufficient_data_check(bundle: EvidenceBundle) -> tuple[InsufficientRun, ...]:
    """Runs (in ``provenance`` order) that cannot support an evaluation; empty means sufficient."""
    comparison = bundle.comparison
    found: list[InsufficientRun] = []
    flagged: set[str] = set()
    for entry in comparison.provenance:
        evidence = bundle.run_evidence(entry.run_id)
        if evidence is None:
            found.append(_entry(entry.run_id, "MANIFEST_MISSING"))
            flagged.add(entry.run_id)
            continue
        reason = _run_reason(evidence)
        if reason is not None:
            found.append(reason)
            flagged.add(entry.run_id)
    if comparison.comparable:
        present = {(d.candidate_run_id, d.metric) for d in comparison.deltas}
        for candidate in comparison.comparison_run_ids:
            if candidate in flagged:
                continue
            for metric in D02_METRICS:
                if (candidate, metric) not in present:
                    found.append(_entry(candidate, "METRIC_MISSING", metric=metric))
    return tuple(found)
