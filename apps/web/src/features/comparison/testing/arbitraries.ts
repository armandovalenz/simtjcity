// Test-only generators for the comparison Feature_Module. Shared shapes come from
// `@simtj/contracts/testing`; these only widen them to the cases the models must handle: every
// D-02 metric for every candidate, null percents with a reason, several mismatches, disclosures
// and an optional limitation. Every generated result is validated against the contract.
import {
  BETTER_DIRECTION,
  COMPARABILITY_FIELDS,
  D02_METRICS,
  METRIC_UNITS,
  parseContract,
  type ComparabilityField,
  type ComparisonResult,
  type D02Metric,
} from '@simtj/contracts';
import { comparisonResultArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';

const grid = fc.integer({ min: 0, max: 1_000_000 }).map((n) => n / 100);

function deltaFor(runId: string, metric: D02Metric, baseline: number, candidate: number) {
  const delta = candidate - baseline;
  const direction = BETTER_DIRECTION[metric];
  const outcome =
    delta === 0
      ? 'UNCHANGED'
      : (delta < 0 && direction === 'LOWER') || (delta > 0 && direction === 'HIGHER')
        ? 'IMPROVED'
        : 'REGRESSED';
  return {
    candidateRunId: runId,
    metric,
    unit: METRIC_UNITS[metric],
    baseline,
    candidate,
    delta,
    deltaPercent: baseline === 0 ? null : (delta / baseline) * 100,
    ...(baseline === 0 ? { deltaPercentReason: 'ZERO_BASELINE' as const } : {}),
    betterDirection: direction,
    outcome,
  };
}

const routability = fc.record({
  requestedTrips: fc.integer({ min: 0, max: 5000 }),
  routedTrips: fc.integer({ min: 0, max: 5000 }),
  unroutableTrips: fc.integer({ min: 0, max: 5000 }),
});

function validated(candidate: unknown): ComparisonResult | null {
  const parsed = parseContract('ComparisonResult', candidate);
  return parsed.ok ? parsed.value : null;
}

/** Any valid result: comparable with a full delta set, or incomparable with several mismatches. */
export const anyComparisonResult: fc.Arbitrary<ComparisonResult> = fc
  .tuple(
    comparisonResultArbitrary,
    fc.array(fc.tuple(grid, grid), { minLength: 20, maxLength: 20 }),
    fc.array(
      fc.record({
        field: fc.constantFrom<ComparabilityField>(...COMPARABILITY_FIELDS),
        a: fc.integer({ min: 0, max: 100_000 }),
        b: fc.integer({ min: 0, max: 100_000 }),
      }),
      { minLength: 1, maxLength: 5 },
    ),
    fc.array(
      fc.record({
        sameVersion: fc.boolean(),
        unroutable: fc.option(fc.tuple(routability, routability), { nil: undefined }),
      }),
      { minLength: 4, maxLength: 4 },
    ),
    fc.option(fc.integer({ min: 0, max: 2_147_483_647 }), { nil: undefined }),
  )
  .map(([base, pairs, mismatchSeeds, disclosureSeeds, limitationSeed]) => {
    const r = base as unknown as ComparisonResult;
    const deltas = r.comparisonRunIds.flatMap((runId, ci) =>
      D02_METRICS.map((metric, mi) => {
        // One baseline value per metric, shared by every candidate (the baseline is one run).
        const b = pairs[mi]?.[0] ?? 0;
        const c = pairs[(ci * 5 + mi) % pairs.length]?.[1] ?? 0;
        return deltaFor(runId, metric, b, c);
      }),
    );
    const mismatches = mismatchSeeds.map((m, i) => ({
      runId: r.comparisonRunIds[i % r.comparisonRunIds.length] ?? r.baselineRunId,
      field: m.field,
      baselineValue:
        m.field === 'seed' || m.field === 'durationSeconds' ? m.a : `value-${String(m.a)}`,
      candidateValue:
        m.field === 'seed' || m.field === 'durationSeconds' ? m.b : `value-${String(m.b)}`,
    }));
    const disclosures = r.comparisonRunIds.flatMap((runId, i) => {
      const seed = disclosureSeeds[i];
      if (seed === undefined) return [];
      return [
        ...(seed.sameVersion ? [{ code: 'SAME_SCENARIO_VERSION' as const, runId }] : []),
        ...(seed.unroutable === undefined
          ? []
          : [
              {
                code: 'UNROUTABLE_TRIPS_DIFFER' as const,
                runId,
                baseline: seed.unroutable[0],
                candidate: seed.unroutable[1],
              },
            ]),
      ];
    });
    return validated({
      ...r,
      deltas: r.comparable ? deltas : [],
      mismatches: r.comparable ? [] : mismatches,
      disclosures,
      limitations:
        limitationSeed === undefined ? [] : [{ code: 'SINGLE_SEED', seed: limitationSeed }],
    });
  })
  .filter((r): r is ComparisonResult => r !== null);

export const comparableResult: fc.Arbitrary<ComparisonResult> = anyComparisonResult.filter(
  (r) => r.comparable,
);
export const incomparableResult: fc.Arbitrary<ComparisonResult> = anyComparisonResult.filter(
  (r) => !r.comparable,
);
export const demandResult: fc.Arbitrary<ComparisonResult> = anyComparisonResult.filter(
  (r) => r.comparisonKind === 'DEMAND',
);
