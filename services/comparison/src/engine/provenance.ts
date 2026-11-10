// Provenance and demand totals (Requirements 7.1, 7.2, 16.13): the baseline first, then
// the candidates in sorted order, for every run and also when `comparable` is false.
import type { ComparisonProvenanceEntry, DemandTotalsEntry } from '@simtj/contracts';
import type { DemandRevisionId } from '../ids.js';
import type { DemandSnapshot, RunSnapshot } from './snapshots.js';

function entry(s: RunSnapshot, role: 'BASELINE' | 'CANDIDATE'): ComparisonProvenanceEntry {
  const { run, manifest } = s;
  return {
    runId: run.runId,
    role,
    scenarioId: run.scenarioId,
    scenarioVersionId: run.scenarioVersionId,
    // Both keys were verified against the run; the manifest key is the run's own pointer.
    resultManifestS3Key: run.resultManifestS3Key ?? '',
    metricsKey: manifest.metricsKey ?? '',
    metricsChecksum: s.metricsChecksum,
    runFingerprint: manifest.runFingerprint,
    networkRevisionId: run.networkRevisionId,
    demandRevisionId: run.demandRevisionId,
    seed: run.seed,
    durationSeconds: run.durationSeconds,
    sumoVersion: manifest.sumoVersion,
  };
}

export function buildProvenance(
  baseline: RunSnapshot,
  candidates: readonly RunSnapshot[],
): ComparisonProvenanceEntry[] {
  return [entry(baseline, 'BASELINE'), ...candidates.map((c) => entry(c, 'CANDIDATE'))];
}

export function buildDemandTotals(
  baseline: RunSnapshot,
  candidates: readonly RunSnapshot[],
  demand: ReadonlyMap<DemandRevisionId, DemandSnapshot>,
): DemandTotalsEntry[] {
  return [baseline, ...candidates].flatMap((s) => {
    const d = demand.get(s.run.demandRevisionId);
    if (d === undefined) return [];
    return [
      {
        runId: s.run.runId,
        demandRevisionId: s.run.demandRevisionId,
        zoneSetRevisionId: d.manifest.zoneSetRevisionId,
        manifestS3Key: d.manifestS3Key,
        manifestChecksum: d.manifestChecksum,
        odTotalsByVehicleClass: d.manifest.assumptions.odTotalsByVehicleClass,
      },
    ];
  });
}
