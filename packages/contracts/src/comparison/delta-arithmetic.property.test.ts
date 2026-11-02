// Property 16 (design "Correctness Properties"; RF-06): the delta arithmetic of a
// `DeltaEntry`. For any finite `baseline` and `candidate` in range and any D-02
// metric, a `ComparisonResult` carrying one delta with `delta = candidate -
// baseline`, `deltaPercent` null iff baseline is 0 (else delta/baseline*100) and
// `unit = METRIC_UNITS[metric]` is accepted; moving `delta` or `deltaPercent` by
// more than twice the tolerance is rejected at that field's path; and any other
// `unit` is rejected at `/deltas/0/unit`.
//
// The test builds a minimal comparable STREET_CHANGE `ComparisonResult` with a
// single candidate so the only degree of freedom is the one delta. Every other
// field is valid, so the only issue a mutation can produce is RF-06's at the
// mutated field. The tolerance is `DELTA_RELATIVE_TOLERANCE * max(1, |baseline|)`
// for `delta` and the same scaled by 100 for `deltaPercent` (RF-06).
//
// Requirements 13.2, 13.3, 13.4.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DELTA_RELATIVE_TOLERANCE } from '../constants/bounds.js';
import { BETTER_DIRECTION } from '../constants/comparison.js';
import { D02_METRICS, METRIC_UNITS, type D02Metric, type MetricUnit } from '../constants/metrics.js';
import { parseContract } from '../validate.js';

const BASELINE_RUN_ID = 'run-baseline0';
const CANDIDATE_RUN_ID = 'run-cand0';
const ALL_UNITS = ['seconds', 'vehicles', 'stops'] as const satisfies readonly MetricUnit[];

/** `-0` counts as `0` so the exact sign of `delta` is stable (DC-15). */
function outcomeFor(delta: number, metric: D02Metric): 'IMPROVED' | 'REGRESSED' | 'UNCHANGED' {
  const d = delta === 0 ? 0 : delta;
  const direction = BETTER_DIRECTION[metric];
  if (d === 0) return 'UNCHANGED';
  if ((d < 0 && direction === 'LOWER') || (d > 0 && direction === 'HIGHER')) return 'IMPROVED';
  return 'REGRESSED';
}

/** A valid `DeltaEntry` obeying RF-06 and RF-32 for the given metric and values. */
function validDelta(
  metric: D02Metric,
  baseline: number,
  candidate: number,
  delta: number,
): Record<string, unknown> {
  return {
    candidateRunId: CANDIDATE_RUN_ID,
    metric,
    unit: METRIC_UNITS[metric],
    baseline,
    candidate,
    delta,
    deltaPercent: baseline === 0 ? null : (delta / baseline) * 100,
    betterDirection: BETTER_DIRECTION[metric],
    outcome: outcomeFor(delta, metric),
  };
}

/** A comparable STREET_CHANGE `ComparisonResult` carrying exactly the one delta. */
function comparisonWith(delta: Record<string, unknown>): Record<string, unknown> {
  const provenanceEntry = (runId: string, role: 'BASELINE' | 'CANDIDATE', index: number) => ({
    runId,
    role,
    scenarioId: `scn-${String(index)}x`,
    scenarioVersionId: 'v000002',
    resultManifestS3Key: `projects/p/runs/${runId}/result-manifest.json`,
    metricsKey: `projects/p/runs/${runId}/metrics.json`,
    metricsChecksum: `sha256:${'0'.repeat(63)}${String(index)}`,
    runFingerprint: `sha256:${'1'.repeat(63)}${String(index)}`,
    networkRevisionId: 'net-zonario01',
    demandRevisionId: 'demand-rush01',
    seed: 42,
    durationSeconds: 600,
    sumoVersion: '1.20.0',
  });
  return {
    schemaVersion: '1.0.0',
    comparisonId: 'cmp-delta00001',
    projectId: 'prj-delta00001',
    comparisonKind: 'STREET_CHANGE',
    baselineRunId: BASELINE_RUN_ID,
    comparisonRunIds: [CANDIDATE_RUN_ID],
    comparable: true,
    mismatches: [],
    deltas: [delta],
    disclosures: [],
    limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
    provenance: [
      provenanceEntry(BASELINE_RUN_ID, 'BASELINE', 0),
      provenanceEntry(CANDIDATE_RUN_ID, 'CANDIDATE', 1),
    ],
    labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
    correlationId: '00000000-0000-4000-8000-000000000000',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

/** The absolute tolerance for `delta` against `candidate - baseline` (RF-06). */
function deltaTolerance(baseline: number): number {
  return DELTA_RELATIVE_TOLERANCE * Math.max(1, Math.abs(baseline));
}

/**
 * An offset that both exceeds `tolerance` and stays numerically distinct from
 * `value` after double rounding. The relative `1e-3 * |value|` term dwarfs the
 * `1e-9` relative tolerance and survives rounding even at large magnitudes,
 * where a fixed `2 * tolerance` offset would be lost (baseline near
 * `Number.MIN_VALUE` makes `deltaPercent` enormous).
 */
function distinguishableOffset(value: number, tolerance: number): number {
  return Math.max(3 * tolerance, Math.abs(value) * 1e-3) + 1;
}

const metricArbitrary = fc.constantFrom<D02Metric>(...D02_METRICS);

// Finite metric values "in range" (design Property 16). The D-02 metrics are
// non-negative magnitudes (seconds, vehicles, stops), so a value is either
// exactly 0 — which exercises the `baseline === 0` branch of RF-06 and the
// `deltaPercent === null` rule — or a non-denormal magnitude in [1e-3, 1e6].
// Denormals near `Number.MIN_VALUE` are excluded: with such a baseline,
// `delta / baseline` overflows to a non-finite `deltaPercent`, which is a shape
// defect Zod rejects before RF-06 runs, not the arithmetic this property checks.
const valueArbitrary = fc.oneof(
  { arbitrary: fc.constant(0), weight: 1 },
  {
    arbitrary: fc.double({ min: 1e-3, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
    weight: 4,
  },
);

/** A metric with a baseline/candidate pair; `delta` is their exact difference. */
const metricAndValues = fc
  .tuple(metricArbitrary, valueArbitrary, valueArbitrary)
  .map(([metric, baseline, candidate]) => ({
    metric,
    baseline,
    candidate,
    delta: candidate - baseline,
  }));

describe('Feature: data-contracts', () => {
  it('Property 16: Delta arithmetic (Validates: Requirements 13.2, 13.3, 13.4)', () => {
    fc.assert(
      fc.property(metricAndValues, ({ metric, baseline, candidate, delta }) => {
        // (1) The arithmetically correct entry is accepted.
        const ok = parseContract(
          'ComparisonResult',
          comparisonWith(validDelta(metric, baseline, candidate, delta)),
        );
        expect(ok.ok).toBe(true);

        // (2) Moving `delta` by more than twice the tolerance is rejected at
        // `/deltas/0/delta`. The offset exceeds the tolerance and stays distinct
        // from the original after double rounding.
        const deltaNudge = distinguishableOffset(delta, deltaTolerance(baseline));
        const badDelta = comparisonWith({
          ...validDelta(metric, baseline, candidate, delta),
          delta: delta + deltaNudge,
        });
        const badDeltaResult = parseContract('ComparisonResult', badDelta);
        expect(badDeltaResult.ok).toBe(false);
        if (!badDeltaResult.ok) {
          expect(badDeltaResult.issues.code).toBe('VALIDATION_ERROR');
          expect(badDeltaResult.issues.fieldErrors.map((fe) => fe.path)).toContain('/deltas/0/delta');
        }

        // (3) When baseline is non-zero, moving `deltaPercent` by more than twice
        // its (scaled) tolerance is rejected at `/deltas/0/deltaPercent`.
        if (baseline !== 0) {
          const valid = validDelta(metric, baseline, candidate, delta);
          const percent = valid['deltaPercent'] as number;
          const percentNudge = distinguishableOffset(percent, deltaTolerance(baseline) * 100);
          const badPercent = comparisonWith({ ...valid, deltaPercent: percent + percentNudge });
          const badPercentResult = parseContract('ComparisonResult', badPercent);
          expect(badPercentResult.ok).toBe(false);
          if (!badPercentResult.ok) {
            expect(badPercentResult.issues.code).toBe('VALIDATION_ERROR');
            expect(badPercentResult.issues.fieldErrors.map((fe) => fe.path)).toContain(
              '/deltas/0/deltaPercent',
            );
          }
        }

        // (4) Any unit other than METRIC_UNITS[metric] is rejected at
        // `/deltas/0/unit`.
        for (const unit of ALL_UNITS) {
          if (unit === METRIC_UNITS[metric]) continue;
          const badUnit = comparisonWith({
            ...validDelta(metric, baseline, candidate, delta),
            unit,
          });
          const badUnitResult = parseContract('ComparisonResult', badUnit);
          expect(badUnitResult.ok).toBe(false);
          if (!badUnitResult.ok) {
            expect(badUnitResult.issues.code).toBe('VALIDATION_ERROR');
            expect(badUnitResult.issues.fieldErrors.map((fe) => fe.path)).toContain(
              '/deltas/0/unit',
            );
          }
        }
      }),
    );
  });
});
