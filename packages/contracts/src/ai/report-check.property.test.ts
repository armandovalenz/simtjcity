// Property 22 (design "Correctness Properties"; DC-14; Requirements 15.5, 15.8):
// `checkReportAgainstComparison` returns the first difference in the DC-14 order.
//
// For any comparable `ComparisonResult` and the `EvaluationReport` built by
// copying its `comparisonId`, `comparisonKind` and deltas into findings, the
// check returns `null`. Mutating `comparisonId`, `comparisonKind`, `comparable`,
// or one value (`baseline`, `candidate`, `delta`, `unit`) of a finding whose
// earlier checks still pass returns the JSON Pointer of that field in the DC-14
// order: `/comparisonId`, then `/comparisonKind`, then `/comparable`, then the
// findings in report order, first difference wins.
//
// The test drives the pure function directly (it does not parse documents): both
// objects are built from shared data so the matched report is a faithful copy of
// the comparison's deltas, and each mutation is the only divergence, so the
// returned pointer is unambiguous. A single candidate (one delta, one finding)
// isolates the per-finding value checks; the mutation coverage also exercises the
// three top-level couplings in order.
//
// Validates: Requirements 15.5, 15.8

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkReportAgainstComparison,
  type EvaluationFinding,
  type EvaluationReport,
} from './evaluation-report.js';
import type { ComparisonResult } from '../comparison/comparison-result.js';
import { BETTER_DIRECTION } from '../constants/comparison.js';
import { D02_METRICS, METRIC_UNITS, type D02Metric } from '../constants/metrics.js';

const UUID = '11111111-2222-3333-4444-666666666666';
const CREATED_AT = '2026-01-02T03:04:05.000Z';
const COMPARISON_ID = 'cmp-report000';
const OTHER_COMPARISON_ID = 'cmp-report001';
const PROJECT_ID = 'prj-report000';
const REPORT_ID = 'rep-report000';
const BASELINE_RUN_ID = 'run-baseline0';

const COMPARISON_KINDS = ['STREET_CHANGE', 'DEMAND'] as const;
type ComparisonKind = (typeof COMPARISON_KINDS)[number];

/** `-0` counts as `0` so `outcome` follows the exact sign of `delta` (DC-15). */
function outcomeFor(delta: number, metric: D02Metric): 'IMPROVED' | 'REGRESSED' | 'UNCHANGED' {
  const d = delta === 0 ? 0 : delta;
  const direction = BETTER_DIRECTION[metric];
  if (d === 0) return 'UNCHANGED';
  if ((d < 0 && direction === 'LOWER') || (d > 0 && direction === 'HIGHER')) return 'IMPROVED';
  return 'REGRESSED';
}

/** A `DeltaEntry` obeying RF-06 and RF-32 over a candidate run and a metric. */
function deltaEntry(
  candidateRunId: string,
  metric: D02Metric,
  baseline: number,
  candidate: number,
): ComparisonResult['deltas'][number] {
  const delta = candidate - baseline;
  return {
    candidateRunId,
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

/** A `ComparisonProvenanceEntry` for a run in a given role. */
function provenanceEntry(
  runId: string,
  role: 'BASELINE' | 'CANDIDATE',
  index: number,
): ComparisonResult['provenance'][number] {
  const digit = String(index % 10);
  return {
    runId,
    role,
    scenarioId: 'scn-report0001',
    scenarioVersionId: 'v000002',
    resultManifestS3Key: `projects/${PROJECT_ID}/runs/${runId}/result-manifest.json`,
    metricsKey: `projects/${PROJECT_ID}/runs/${runId}/metrics.json`,
    metricsChecksum: `sha256:${'0'.repeat(63)}${digit}`,
    runFingerprint: `sha256:${'1'.repeat(63)}${digit}`,
    networkRevisionId: 'net-zonario01',
    demandRevisionId: 'demand-rush01',
    seed: 42,
    durationSeconds: 600,
    sumoVersion: '1.20.0',
  };
}

/** A comparable `ComparisonResult` with one delta per candidate on its metric. */
function comparisonWith(
  comparisonKind: ComparisonKind,
  deltas: ComparisonResult['deltas'],
  comparisonRunIds: readonly string[],
): ComparisonResult {
  const provenance = [
    provenanceEntry(BASELINE_RUN_ID, 'BASELINE', 0),
    ...comparisonRunIds.map((runId, i) => provenanceEntry(runId, 'CANDIDATE', i + 1)),
  ];
  return {
    schemaVersion: '1.0.0',
    comparisonId: COMPARISON_ID,
    projectId: PROJECT_ID,
    comparisonKind,
    baselineRunId: BASELINE_RUN_ID,
    comparisonRunIds: [...comparisonRunIds],
    comparable: true,
    mismatches: [],
    deltas,
    disclosures: [],
    limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
    provenance,
    labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
    correlationId: UUID,
    createdAt: CREATED_AT,
  };
}

/** A finding copying a delta's matched values, as the report would. */
function findingFrom(delta: ComparisonResult['deltas'][number]): EvaluationFinding {
  return {
    metric: delta.metric,
    candidateRunId: delta.candidateRunId,
    baseline: delta.baseline,
    candidate: delta.candidate,
    delta: delta.delta,
    unit: delta.unit,
    evidenceRunIds: [BASELINE_RUN_ID, delta.candidateRunId],
  };
}

/** The matching `EvaluationReport`: ids, kind and findings copied from `c`. */
function reportFor(c: ComparisonResult, findings: readonly EvaluationFinding[]): EvaluationReport {
  return {
    schemaVersion: '1.0.0',
    reportId: REPORT_ID,
    projectId: PROJECT_ID,
    comparisonId: c.comparisonId,
    comparisonKind: c.comparisonKind,
    baselineRunId: BASELINE_RUN_ID,
    comparisonRunIds: [...c.comparisonRunIds],
    comparable: c.comparable,
    findings: [...findings],
    numericDeltasSource: 'computed-tool',
    narrative: 'A narrative citing the computed deltas.',
    limitations: ['Demand in this simulation is synthetic, not observed.'],
    correlationId: UUID,
    createdAt: CREATED_AT,
  };
}

const metricArbitrary = fc.constantFrom<D02Metric>(...D02_METRICS);
const comparisonKindArbitrary = fc.constantFrom<ComparisonKind>(...COMPARISON_KINDS);
// Finite non-negative metric magnitudes; 0 exercises the deltaPercent-null branch.
const valueArbitrary = fc.oneof(
  { arbitrary: fc.constant(0), weight: 1 },
  {
    arbitrary: fc.double({ min: 1e-3, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
    weight: 4,
  },
);

// The per-finding numeric value fields, in the stable order the check walks
// them; `unit` is exercised on its own because it is not a number.
const NUMERIC_VALUE_FIELDS = ['baseline', 'candidate', 'delta'] as const;

describe('Feature: data-contracts', () => {
  it('Property 22: Report check finds the first difference (Validates: Requirements 15.5, 15.8)', () => {
    fc.assert(
      fc.property(
        comparisonKindArbitrary,
        metricArbitrary,
        valueArbitrary,
        valueArbitrary,
        (comparisonKind, metric, baseline, candidate) => {
          const candidateRunId = 'run-cand0';
          const delta = deltaEntry(candidateRunId, metric, baseline, candidate);
          const comparison = comparisonWith(comparisonKind, [delta], [candidateRunId]);
          const finding = findingFrom(delta);
          const report = reportFor(comparison, [finding]);

          // (0) A faithful copy matches: no difference.
          expect(checkReportAgainstComparison(report, comparison)).toBeNull();

          // (1) A different comparisonId is the first failing check.
          expect(
            checkReportAgainstComparison({ ...report, comparisonId: OTHER_COMPARISON_ID }, comparison),
          ).toEqual({ path: '/comparisonId', reason: 'COMPARISON_ID' });

          // (2) comparisonKind is checked after comparisonId: with the id still
          // matching, the other kind is reported at /comparisonKind.
          const otherKind: ComparisonKind =
            comparisonKind === 'STREET_CHANGE' ? 'DEMAND' : 'STREET_CHANGE';
          expect(
            checkReportAgainstComparison({ ...report, comparisonKind: otherKind }, comparison),
          ).toEqual({ path: '/comparisonKind', reason: 'COMPARISON_KIND' });

          // (3) comparable is checked after the kind: flipping it (with id and
          // kind matching) is reported at /comparable.
          expect(
            checkReportAgainstComparison({ ...report, comparable: false }, comparison),
          ).toEqual({ path: '/comparable', reason: 'COMPARABLE' });

          // (4) A finding naming a (candidateRunId, metric) pair with no matching
          // delta is reported at the finding's base pointer, after the couplings.
          const otherMetric: D02Metric =
            metric === 'meanTravelTimeSeconds' ? 'meanStopCount' : 'meanTravelTimeSeconds';
          const unmatched = reportFor(comparison, [{ ...finding, metric: otherMetric }]);
          expect(checkReportAgainstComparison(unmatched, comparison)).toEqual({
            path: '/findings/0',
            reason: 'FINDING_NOT_IN_COMPARISON',
          });

          // (5a) Each matched numeric value field, when it alone diverges from
          // the delta, is reported at its own pointer with VALUE_MISMATCH. A +1
          // offset is exact and never equals the original finite magnitude.
          for (const field of NUMERIC_VALUE_FIELDS) {
            const mutated: EvaluationFinding = { ...finding, [field]: finding[field] + 1 };
            const mismatch = checkReportAgainstComparison(
              reportFor(comparison, [mutated]),
              comparison,
            );
            expect(mismatch).toEqual({ path: `/findings/0/${field}`, reason: 'VALUE_MISMATCH' });
          }

          // (5b) A diverging `unit` is reported at `/findings/0/unit`.
          const wrongUnit = METRIC_UNITS[metric] === 'seconds' ? 'vehicles' : 'seconds';
          expect(
            checkReportAgainstComparison(
              reportFor(comparison, [{ ...finding, unit: wrongUnit }]),
              comparison,
            ),
          ).toEqual({ path: '/findings/0/unit', reason: 'VALUE_MISMATCH' });

          // (6) DC-14 ordering holds when several checks would fail at once: a
          // wrong comparisonId plus a wrong kind plus a wrong finding value still
          // reports only the comparisonId, the earliest check.
          expect(
            checkReportAgainstComparison(
              {
                ...report,
                comparisonId: OTHER_COMPARISON_ID,
                comparisonKind: otherKind,
                findings: [{ ...finding, delta: finding.delta + 1 }],
              },
              comparison,
            ),
          ).toEqual({ path: '/comparisonId', reason: 'COMPARISON_ID' });
        },
      ),
    );
  });
});
