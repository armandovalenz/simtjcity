import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { measured, percentile } from './measurements.js';

describe('Feature: integrated-e2e', () => {
  it('Property 23: Measurements are measured or null (Validates: Requirements 11.5, 11.7)', () => {
    // Feature: integrated-e2e, Property 23: Measurements are measured or null
    // @req REQ-INTEGRATED-E2E-11
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 1, maxLength: 30 }), fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 }), (xs, p, q) => {
        const s = [...xs].sort((a, b) => a - b);
        const ref = s[Math.max(1, Math.ceil((p / 100) * s.length)) - 1];
        expect(percentile(xs, p)).toBe(ref);
        const [lo, hi] = p <= q ? [p, q] : [q, p];
        expect(percentile(xs, lo) ?? Number.NaN).toBeLessThanOrEqual(percentile(xs, hi) ?? Number.NaN);
      }),
    );
    expect(percentile([], 50)).toBeNull();
    for (const bad of [undefined, null, Number.NaN, Infinity, -Infinity]) {
      const m = measured(bad, 'ms', 'no sample');
      expect(m.value).toBeNull();
    }
    expect(measured(3, 'ms', 'r')).toEqual({ value: 3, unit: 'ms' });
  });
});
