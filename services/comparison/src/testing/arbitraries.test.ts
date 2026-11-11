import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_COMPARISON_RUNS,
  MAX_METRIC_VALUE,
  MAX_RUN_DURATION_SECONDS,
  MAX_SEED,
  MIN_RUN_DURATION_SECONDS,
  D02_METRICS,
} from '@simtj/contracts';
import {
  comparisonInputArbitrary,
  differentDuration,
  differentSeed,
  metricValueArbitrary,
} from './arbitraries.js';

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

describe('different-field helpers stay inside the contract bounds', () => {
  // Counterexample: baseline seed MAX_SEED with a drawn seed equal to it used to yield
  // MAX_SEED + 1, which the Run contract rejects at /seed.
  it('differentSeed never leaves [0, MAX_SEED] at the upper bound', () => {
    expect(differentSeed(MAX_SEED, MAX_SEED)).toBe(MAX_SEED - 1);
    expect(differentSeed(0, 0)).toBe(1);
  });
  it('differentDuration never leaves the duration bounds', () => {
    expect(differentDuration(MIN_RUN_DURATION_SECONDS, MIN_RUN_DURATION_SECONDS)).toBe(61);
    expect(differentDuration(MAX_RUN_DURATION_SECONDS, MAX_RUN_DURATION_SECONDS)).toBe(7_199);
  });
  it('property: result differs from base and is in range', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(0, 1, MAX_SEED - 1, MAX_SEED),
        fc.integer({ min: 0, max: MAX_SEED }),
        (base, drawn) => {
          const r = differentSeed(base, drawn);
          expect(r).not.toBe(base);
          expect(r).toBeGreaterThanOrEqual(0);
          expect(r).toBeLessThanOrEqual(MAX_SEED);
        },
      ),
    );
  });
});
