// Property 15 (design "Correctness Properties"; Requirements 5.4, 5.5, 5.6,
// 5.7, 13.5): a `ComparisonResult` is accepted exactly when the RF-05
// comparability-coupling rule holds. The generator draws `comparable`, the
// presence of `mismatches`, the presence of `deltas`, whether the baseline run
// is also listed as a candidate, and whether a drawn delta's `candidateRunId`
// is a candidate — each independently. Every other field (provenance,
// disclosures, limitations, labels, and each delta's RF-06/RF-32 arithmetic) is
// held valid, so acceptance turns only on the coupling under test. Acceptance is
// compared against a reference predicate written from the design statement:
//
//   accept iff all of:
//     - comparable false  => deltas empty and mismatches non-empty
//     - comparable true   => mismatches empty
//     - baselineRunId not in comparisonRunIds
//     - every delta's candidateRunId in comparisonRunIds
//
// Validates: Requirements 5.4, 5.5, 5.6, 5.7, 13.5

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';
import { BETTER_DIRECTION } from '../constants/comparison.js';
import { METRIC_UNITS, type D02Metric } from '../constants/metrics.js';

const UUID = '11111111-2222-3333-4444-666666666666';
const CREATED_AT = '2026-01-02T03:04:05.000Z';
const BASELINE_RUN_ID = 'run-baseline0';
const CANDIDATE_RUN_IDS = ['run-candidate0', 'run-candidate1'] as const;
// A run ID that is well-formed but never a member of `comparisonRunIds`.
const FOREIGN_RUN_ID = 'run-foreign00';

/** A `ComparisonProvenanceEntry` for a run in a given role. */
function provenanceEntry(
  runId: string,
  role: 'BASELINE' | 'CANDIDATE',
  index: number,
): Record<string, unknown> {
  const digit = String(index % 10);
  return {
    runId,
    role,
    scenarioId: 'scn-zonario01',
    scenarioVersionId: 'v000002',
    resultManifestS3Key: `projects/prj-tijuana/runs/${runId}/result-manifest.json`,
    metricsKey: `projects/prj-tijuana/runs/${runId}/metrics.json`,
    metricsChecksum: `sha256:${'0'.repeat(63)}${digit}`,
    runFingerprint: `sha256:${'1'.repeat(63)}${digit}`,
    networkRevisionId: 'net-zonario01',
    demandRevisionId: 'demand-rush01',
    seed: 42,
    durationSeconds: 600,
    sumoVersion: '1.20.0',
  };
}

/**
 * A `DeltaEntry` obeying RF-06 and RF-32 (so only RF-05 coupling decides
 * acceptance): `delta = candidate - baseline` exactly, `deltaPercent` null iff
 * baseline is 0, `unit` and `betterDirection` from the metric, and `outcome`
 * from the sign of `delta`.
 */
function validDelta(candidateRunId: string, metric: D02Metric): Record<string, unknown> {
  const baseline = 100;
  const candidate = 80;
  const delta = candidate - baseline;
  const direction = BETTER_DIRECTION[metric];
  const outcome =
    delta === 0
      ? 'UNCHANGED'
      : (delta < 0 && direction === 'LOWER') || (delta > 0 && direction === 'HIGHER')
        ? 'IMPROVED'
        : 'REGRESSED';
  return {
    candidateRunId,
    metric,
    unit: METRIC_UNITS[metric],
    baseline,
    candidate,
    delta,
    deltaPercent: (delta / baseline) * 100,
    betterDirection: direction,
    outcome,
  };
}

/** Provenance for the baseline plus one CANDIDATE entry per run in `runIds`. */
function provenanceFor(runIds: readonly string[]): Record<string, unknown>[] {
  return [
    provenanceEntry(BASELINE_RUN_ID, 'BASELINE', 0),
    ...runIds.map((runId, i) => provenanceEntry(runId, 'CANDIDATE', i + 1)),
  ];
}

const D02_METRIC_ARB = fc.constantFrom<D02Metric>(
  'meanTravelTimeSeconds',
  'meanWaitingTimeSeconds',
  'totalDelaySeconds',
  'throughputVehicles',
  'meanStopCount',
);

describe('Feature: data-contracts', () => {
  it('Property 15: Comparability coupling (Validates: Requirements 5.4, 5.5, 5.6, 5.7, 13.5)', () => {
    fc.assert(
      fc.property(
        fc.boolean(), // comparable
        fc.boolean(), // includeMismatch
        fc.boolean(), // includeDelta
        fc.boolean(), // baselineAlsoCandidate: put baselineRunId into comparisonRunIds
        fc.boolean(), // deltaCandidateInSet: the drawn delta references a candidate (true) or a foreign run (false)
        D02_METRIC_ARB,
        (comparable, includeMismatch, includeDelta, baselineAlsoCandidate, deltaCandidateInSet, metric) => {
          // comparisonRunIds: the two candidates, plus the baseline when the
          // "baseline is also a candidate" case is drawn. Provenance matches the
          // full list so RF-30 stays satisfied regardless.
          const comparisonRunIds = baselineAlsoCandidate
            ? [...CANDIDATE_RUN_IDS, BASELINE_RUN_ID]
            : [...CANDIDATE_RUN_IDS];
          const comparisonRunIdSet = new Set(comparisonRunIds);

          const mismatches = includeMismatch
            ? [
                {
                  runId: CANDIDATE_RUN_IDS[0],
                  field: 'seed' as const,
                  baselineValue: 42,
                  candidateValue: 7,
                },
              ]
            : [];

          const deltaCandidateRunId = deltaCandidateInSet ? CANDIDATE_RUN_IDS[0] : FOREIGN_RUN_ID;
          const deltas = includeDelta ? [validDelta(deltaCandidateRunId, metric)] : [];

          const doc: Record<string, unknown> = {
            schemaVersion: '1.0.0',
            comparisonId: 'cmp-zonario02',
            projectId: 'prj-tijuana',
            comparisonKind: 'STREET_CHANGE',
            baselineRunId: BASELINE_RUN_ID,
            comparisonRunIds,
            comparable,
            mismatches,
            deltas,
            disclosures: [],
            limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
            provenance: provenanceFor(comparisonRunIds),
            labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
            correlationId: UUID,
            createdAt: CREATED_AT,
          };

          // Reference predicate from the design statement of Property 15 (RF-05).
          const comparableOk = comparable
            ? mismatches.length === 0
            : deltas.length === 0 && mismatches.length > 0;
          const baselineOk = !comparisonRunIdSet.has(BASELINE_RUN_ID);
          const deltaRunsOk = deltas.every((d) =>
            comparisonRunIdSet.has(d['candidateRunId'] as string),
          );
          const expected = comparableOk && baselineOk && deltaRunsOk;

          expect(parseContract('ComparisonResult', doc).ok).toBe(expected);
        },
      ),
    );
  });
});
