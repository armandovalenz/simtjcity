// Property 39 (design "Correctness Properties"; RF-32, DC-15): a delta's
// `betterDirection` must equal `BETTER_DIRECTION[metric]` and its `outcome` must
// follow the exact sign of `delta` against that direction — `UNCHANGED` for
// `delta` = 0 (with `-0` counting as 0), `IMPROVED` for `delta` < 0 with `LOWER`
// or `delta` > 0 with `HIGHER`, `REGRESSED` otherwise. A `ComparisonResult` that
// is otherwise valid is accepted exactly when both hold, and a rejection names
// only `/deltas/0/betterDirection` or `/deltas/0/outcome`.
//
// The delta, baseline and candidate are drawn RF-06-consistent (baseline 0,
// candidate equal to the delta, deltaPercent null) so RF-06 and the other
// ComparisonResult refinements never fire and the test isolates RF-32.
//
// Requirements 13.7, 13.8, 13.9.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';
import { DATA_LABELS } from '../constants/labels.js';
import { D02_METRICS, METRIC_UNITS, type D02Metric } from '../constants/metrics.js';
import {
  BETTER_DIRECTION,
  DELTA_OUTCOMES,
  type BetterDirection,
  type DeltaOutcome,
} from '../constants/comparison.js';
import { DELTA_RELATIVE_TOLERANCE } from '../constants/bounds.js';
import { parseContract } from '../validate.js';

const BASELINE_RUN_ID = 'run-baseline0';
const CANDIDATE_RUN_ID = 'run-cand0';
const CORRELATION_ID = '00000000-0000-4000-8000-000000000000';
const CREATED_AT = '2026-01-01T00:00:00Z';

/** A fixed, valid provenance entry for a run in a role (RF-30). */
function provenanceEntry(runId: string, role: 'BASELINE' | 'CANDIDATE', index: number) {
  return {
    runId,
    role,
    scenarioId: `scn-${String(index)}x`,
    scenarioVersionId: 'v000002',
    resultManifestS3Key: `projects/p/runs/${runId}/result-manifest.json`,
    metricsKey: `projects/p/runs/${runId}/metrics.json`,
    metricsChecksum: `sha256:${'0'.repeat(63)}${String(index % 10)}`,
    runFingerprint: `sha256:${'1'.repeat(63)}${String(index % 10)}`,
    networkRevisionId: 'net-zonario01',
    demandRevisionId: 'demand-rush01',
    seed: 42,
    durationSeconds: 600,
    sumoVersion: '1.20.0',
  };
}

/**
 * A comparable STREET_CHANGE `ComparisonResult` with exactly one delta on
 * `metric`, `delta` (baseline 0, candidate = delta, deltaPercent null) and the
 * `betterDirection`/`outcome` under test. Everything else is RF-valid.
 */
function buildDocument(
  metric: D02Metric,
  delta: number,
  betterDirection: BetterDirection,
  outcome: DeltaOutcome,
): Record<string, unknown> {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.ComparisonResult,
    comparisonId: 'cmp-a1',
    projectId: 'prj-a1',
    comparisonKind: 'STREET_CHANGE',
    baselineRunId: BASELINE_RUN_ID,
    comparisonRunIds: [CANDIDATE_RUN_ID],
    comparable: true,
    mismatches: [],
    deltas: [
      {
        candidateRunId: CANDIDATE_RUN_ID,
        metric,
        unit: METRIC_UNITS[metric],
        baseline: 0,
        candidate: delta,
        delta,
        deltaPercent: null,
        betterDirection,
        outcome,
      },
    ],
    disclosures: [{ code: 'SAME_SCENARIO_VERSION', runId: CANDIDATE_RUN_ID }],
    limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
    provenance: [
      provenanceEntry(BASELINE_RUN_ID, 'BASELINE', 0),
      provenanceEntry(CANDIDATE_RUN_ID, 'CANDIDATE', 1),
    ],
    labels: [...DATA_LABELS],
    correlationId: CORRELATION_ID,
    createdAt: CREATED_AT,
  };
}

/** The reference outcome for a delta against a direction (`-0` counts as 0, DC-15). */
function referenceOutcome(delta: number, direction: BetterDirection): DeltaOutcome {
  const d = delta === 0 ? 0 : delta;
  if (d === 0) return 'UNCHANGED';
  if ((d < 0 && direction === 'LOWER') || (d > 0 && direction === 'HIGHER')) return 'IMPROVED';
  return 'REGRESSED';
}

// Deltas spanning 0, -0, ±Number.MIN_VALUE, values just inside the RF-06
// tolerance on both sides of 0, and ordinary positive and negative values.
const deltaArbitrary: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(
    0,
    -0,
    Number.MIN_VALUE,
    -Number.MIN_VALUE,
    DELTA_RELATIVE_TOLERANCE / 2,
    -DELTA_RELATIVE_TOLERANCE / 2,
  ),
  fc.double({ min: -1_000, max: 1_000, noNaN: true, noDefaultInfinity: true }),
);

const caseArbitrary = fc.record({
  metric: fc.constantFrom<D02Metric>(...D02_METRICS),
  delta: deltaArbitrary,
  betterDirection: fc.constantFrom<BetterDirection>('LOWER', 'HIGHER'),
  outcome: fc.constantFrom<DeltaOutcome>(...DELTA_OUTCOMES),
});

describe('Feature: data-contracts', () => {
  it('Property 39: Better direction and outcome follow the metric and the delta sign (Validates: Requirements 13.7, 13.8, 13.9)', () => {
    fc.assert(
      fc.property(caseArbitrary, ({ metric, delta, betterDirection, outcome }) => {
        const doc = buildDocument(metric, delta, betterDirection, outcome);
        const result = parseContract('ComparisonResult', doc);

        const expectedDirection = BETTER_DIRECTION[metric];
        const directionOk = betterDirection === expectedDirection;
        // RF-32 derives the outcome from the metric's canonical direction, not
        // the stored `betterDirection`.
        const outcomeOk = outcome === referenceOutcome(delta, expectedDirection);

        if (directionOk && outcomeOk) {
          expect(result.ok).toBe(true);
          return;
        }

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.issues.code).toBe('VALIDATION_ERROR');

        const expectedPaths: string[] = [];
        if (!directionOk) expectedPaths.push('/deltas/0/betterDirection');
        if (!outcomeOk) expectedPaths.push('/deltas/0/outcome');

        const paths = result.issues.fieldErrors.map((fe) => fe.path).sort();
        expect(paths).toEqual([...expectedPaths].sort());
        for (const fe of result.issues.fieldErrors) {
          expect(['/deltas/0/betterDirection', '/deltas/0/outcome']).toContain(fe.path);
          expect(fe.code).toBe('INVARIANT_VIOLATED');
        }
      }),
    );
  });
});
