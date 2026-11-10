import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_COMPARISON_RUNS, MAX_METRIC_VALUE, D02_METRICS } from '@simtj/contracts';
import { comparisonInputArbitrary, metricValueArbitrary } from './arbitraries.js';

describe('Run_Snapshot arbitraries', () => {
  it('build contract-valid snapshots with distinct run ids and bounded candidates', () => {
    fc.assert(
      fc.property(comparisonInputArbitrary(), (input) => {
        const ids = [input.baseline, ...input.candidates].map((s) => s.run.runId);
        expect(new Set(ids).size).toBe(ids.length);
        expect(input.candidates.length).toBeGreaterThanOrEqual(1);
        expect(input.candidates.length).toBeLessThanOrEqual(MAX_COMPARISON_RUNS);
        for (const s of [input.baseline, ...input.candidates]) {
          for (const m of D02_METRICS) {
            expect(s.metrics[m]).toBeGreaterThanOrEqual(0);
            expect(s.metrics[m]).toBeLessThanOrEqual(MAX_METRIC_VALUE);
          }
        }
      }),
    );
  });
  it('draws forced zeros and non-zero values', () => {
    const samples = fc.sample(metricValueArbitrary, 400);
    expect(samples.some((v) => v === 0)).toBe(true);
    expect(samples.some((v) => v > 0)).toBe(true);
  });
  it('each flag means the field differs from the baseline, and no flag means equal', () => {
    fc.assert(
      fc.property(comparisonInputArbitrary(), (input) => {
        input.candidates.forEach((c, k) => {
          const fl = input.flags[k];
          if (fl === undefined) throw new Error('flag missing');
          expect(c.run.networkRevisionId !== input.baseline.run.networkRevisionId).toBe(
            fl.networkRevisionId,
          );
          expect(c.run.demandRevisionId !== input.baseline.run.demandRevisionId).toBe(
            fl.demandRevisionId,
          );
          expect(c.run.seed !== input.baseline.run.seed).toBe(fl.seed);
          expect(c.run.durationSeconds !== input.baseline.run.durationSeconds).toBe(
            fl.durationSeconds,
          );
          expect(c.manifest.sumoVersion !== input.baseline.manifest.sumoVersion).toBe(
            fl.sumoVersion,
          );
          expect(
            c.version.interventionsChecksum !== input.baseline.version.interventionsChecksum,
          ).toBe(fl.interventionsChecksum);
        });
      }),
    );
  });
});
