import { D02_METRICS, type D02Metric } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkDeltas, oracleDeltas } from './delta-oracle.js';

const metrics = fc.record(Object.fromEntries(D02_METRICS.map((m) => [m, fc.double({ min: 0, max: 1e6, noNaN: true })])) as Record<D02Metric, fc.Arbitrary<number>>);
describe('Feature: integrated-e2e', () => {
  it('Property 10: Delta oracle agreement (Validates: Requirements 4.3, 4.4)', () => {
    // Feature: integrated-e2e, Property 10: Delta oracle agreement
    // @req REQ-INTEGRATED-E2E-04
    fc.assert(
      fc.property(metrics, metrics, (b, c) => {
        const o = oracleDeltas(b, c);
        const deltas = D02_METRICS.map((metric) => ({ metric, candidateRunId: 'run-c', delta: o[metric] }));
        expect(checkDeltas(true, b, new Map([['run-c', c]]), deltas).ok).toBe(true);
        const bad = deltas.map((d, i) => (i === 0 ? { ...d, delta: d.delta + 1 } : d));
        expect(checkDeltas(true, b, new Map([['run-c', c]]), bad)).toMatchObject({ code: 'E2E_DELTA_MISMATCH' });
        expect(checkDeltas(false, b, new Map(), []).ok).toBe(false);
      }),
    );
  });
});
