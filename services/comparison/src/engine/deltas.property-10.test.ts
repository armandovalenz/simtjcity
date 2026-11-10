// Feature: scenario-comparison, Property 10: Delta entries follow the formula and the outcome rule
import { BETTER_DIRECTION, D02_METRICS, MAX_DELTA_PERCENT, METRIC_UNITS } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary, metricValueArbitrary } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';
import { computeDeltaEntry } from './deltas.js';

const RUN = 'run-01aaaaaaaaaaaaaaaaaaaaaaaa';

describe('Property 10: Delta entries follow the formula and the outcome rule', () => {
  it('Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 2.7', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...D02_METRICS),
        metricValueArbitrary,
        metricValueArbitrary,
        (metric, b, c) => {
          const e = computeDeltaEntry(RUN, metric, b, c);
          const delta = c - b;
          expect(e.delta).toBe(delta === 0 ? 0 : delta);
          expect(Object.is(e.delta, -0)).toBe(false);
          expect(e.baseline).toBe(b);
          expect(e.candidate).toBe(c);
          if (b === 0) {
            expect(e.deltaPercent).toBeNull();
            expect(e.deltaPercentReason).toBe('ZERO_BASELINE');
          } else {
            const pct = (e.delta / b) * 100;
            if (Number.isFinite(pct) && Math.abs(pct) <= MAX_DELTA_PERCENT) {
              expect(e.deltaPercent).toBe(pct === 0 ? 0 : pct);
              expect(Object.is(e.deltaPercent, -0)).toBe(false);
              expect(e.deltaPercentReason).toBeUndefined();
            } else {
              expect(e.deltaPercent).toBeNull();
              expect(e.deltaPercentReason).toBe('OUT_OF_RANGE');
            }
          }
          expect(e.unit).toBe(METRIC_UNITS[metric]);
          expect(e.betterDirection).toBe(BETTER_DIRECTION[metric]);
          const better = BETTER_DIRECTION[metric] === 'LOWER' ? delta < 0 : delta > 0;
          expect(e.outcome).toBe(delta === 0 ? 'UNCHANGED' : better ? 'IMPROVED' : 'REGRESSED');
        },
      ),
    );
  });
  it('the engine copies verified metrics: candidates in sorted order, D-02 order inside each', () => {
    fc.assert(
      fc.property(
        comparisonInputArbitrary({
          maxCandidates: 4,
          flags: fc.constant({
            networkRevisionId: false,
            demandRevisionId: false,
            seed: false,
            durationSeconds: false,
            sumoVersion: false,
            interventionsChecksum: false,
            scenarioId: false,
            scenarioVersionId: false,
            routability: false,
          }),
        }),
        (input) => {
          const r = compareRuns(input.baseline, input.candidates);
          if ('rejected' in r) throw new Error('unexpected rejection');
          const sorted = [...input.candidates].sort((a, b) => (a.run.runId < b.run.runId ? -1 : 1));
          const expected = sorted.flatMap((c) =>
            D02_METRICS.map((m) => ({
              id: c.run.runId,
              m,
              b: input.baseline.metrics[m],
              c: c.metrics[m],
            })),
          );
          expect(
            r.deltas.map((d) => ({
              id: d.candidateRunId,
              m: d.metric,
              b: d.baseline,
              c: d.candidate,
            })),
          ).toEqual(expected);
        },
      ),
    );
  });
});
