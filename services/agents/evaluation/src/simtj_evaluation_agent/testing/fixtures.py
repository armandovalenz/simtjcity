"""Fixture-based evidence for tests: the contracts' Zona Río comparison, labelled FIXTURE.

Nothing here calls a model, a service or AWS. Manifests are the committed contract fixture
with run-specific fields overridden to match the comparison's ``provenance``.
"""

import hashlib
from typing import Any

from simtj_contracts import fixtures as _fixtures

from simtj_evaluation_agent.contracts import ComparisonResult, load_json, parse_contract
from simtj_evaluation_agent.worker.bundle import EvidenceBundle, RunEvidence

_VALID = _fixtures.FIXTURES_DIR / "valid"
FIXTURE_LABEL = "FIXTURE: committed contract fixtures, not a real execution"


def load_wire(contract_dir: str, name: str) -> dict[str, Any]:
    return load_json((_VALID / contract_dir / "1.0.0" / f"{name}.json").read_bytes())


def comparison_fixture(name: str = "comparable-street-change") -> ComparisonResult:
    parsed = parse_contract("ComparisonResult", load_wire("comparison-result", name))
    assert parsed.ok, parsed.issues
    return parsed.value  # type: ignore[return-value]


def complete_comparison_fixture() -> ComparisonResult:
    """The comparable fixture extended to all five D-02 metrics (derived values, FIXTURE)."""
    wire = load_wire("comparison-result", "comparable-street-change")
    have = {d["metric"] for d in wire["deltas"]}
    extra = {
        "meanWaitingTimeSeconds": ("seconds", 40.0, 50.0, "LOWER", "REGRESSED"),
        "totalDelaySeconds": ("seconds", 900.0, 800.0, "LOWER", "IMPROVED"),
        "meanStopCount": ("stops", 2.0, 2.0, "LOWER", "UNCHANGED"),
    }
    for metric, (unit, base, cand, direction, outcome) in extra.items():
        if metric not in have:
            wire["deltas"].append(
                {
                    "candidateRunId": wire["comparisonRunIds"][0],
                    "metric": metric,
                    "unit": unit,
                    "baseline": base,
                    "candidate": cand,
                    "delta": cand - base,
                    "deltaPercent": (cand - base) / base * 100,
                    "betterDirection": direction,
                    "outcome": outcome,
                }
            )
    parsed = parse_contract("ComparisonResult", wire)
    assert parsed.ok, parsed.issues
    return parsed.value  # type: ignore[return-value]


def metrics_bytes_for(run_id: str) -> bytes:
    return f'{{"runId":"{run_id}","meanTravelTimeSeconds":120}}'.encode()


def manifest_for(entry: Any, metrics: bytes) -> dict[str, Any]:
    """A ResultManifest consistent with one ``provenance`` entry and the given metrics bytes."""
    manifest = load_wire("result-manifest", "succeeded")
    metrics_key = entry.metrics_key
    checksums = [
        c for c in manifest["artifactChecksums"] if not c["s3Key"].endswith("metrics.json")
    ]
    checksums.append(
        {"s3Key": metrics_key, "checksum": f"sha256:{hashlib.sha256(metrics).hexdigest()}"}
    )
    manifest.update(
        runId=entry.run_id,
        scenarioVersionId=entry.scenario_version_id,
        networkRevisionId=entry.network_revision_id,
        demandRevisionId=entry.demand_revision_id,
        seed=entry.seed,
        durationSeconds=entry.duration_seconds,
        sumoVersion=entry.sumo_version,
        metricsKey=metrics_key,
        artifactChecksums=checksums,
    )
    assert parse_contract("ResultManifest", manifest).ok
    return manifest


def run_wire_for(entry: Any, status: str = "SUCCEEDED") -> dict[str, Any]:
    wire = load_wire("run", "succeeded")
    wire.update(
        runId=entry.run_id,
        status=status,
        scenarioId=entry.scenario_id,
        scenarioVersionId=entry.scenario_version_id,
        networkRevisionId=entry.network_revision_id,
        demandRevisionId=entry.demand_revision_id,
        seed=entry.seed,
        durationSeconds=entry.duration_seconds,
    )
    return wire


def bundle_fixture(c: ComparisonResult | None = None) -> EvidenceBundle:
    comparison = c or complete_comparison_fixture()
    runs = []
    for entry in comparison.provenance:
        metrics = metrics_bytes_for(entry.run_id)
        runs.append(
            RunEvidence(
                run_id=entry.run_id,
                status="SUCCEEDED",
                results_kind="OK",
                run=run_wire_for(entry),
                manifest=manifest_for(entry, metrics),
                metrics_bytes=metrics,
            )
        )
    return EvidenceBundle(comparison=comparison, runs=tuple(runs))
