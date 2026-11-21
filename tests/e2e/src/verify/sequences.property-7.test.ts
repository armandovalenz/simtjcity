import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkStrictlyIncreasing } from './sequences.js';

describe('Feature: integrated-e2e', () => {
  it('Property 7: Event sequence check (Validates: Requirements 3.3)', () => {
    // Feature: integrated-e2e, Property 7: Event sequence check
    // @req REQ-INTEGRATED-E2E-03
    const inc = fc.uniqueArray(fc.nat(10_000), { minLength: 2, maxLength: 20 }).map((a) => a.sort((x, y) => x - y));
    fc.assert(
      fc.property(inc, fc.nat(), fc.nat(), (xs, pick, delta) => {
        expect(checkStrictlyIncreasing(xs)).toEqual({ ok: true });
        const i = 1 + (pick % (xs.length - 1));
        const bad = [...xs];
        bad[i] = (xs[i - 1] as number) - (delta % 5);
        const r = checkStrictlyIncreasing(bad);
        expect(r).toEqual({ ok: false, index: i });
      }),
    );
    expect(checkStrictlyIncreasing([])).toEqual({ ok: true });
  });
});
