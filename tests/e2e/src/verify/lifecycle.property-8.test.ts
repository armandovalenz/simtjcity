import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LIFECYCLE, isOrderedSubsequence } from './lifecycle.js';

describe('Feature: integrated-e2e', () => {
  it('Property 8: Lifecycle subsequence check (Validates: Requirements 3.4)', () => {
    // Feature: integrated-e2e, Property 8: Lifecycle subsequence check
    // @req REQ-INTEGRATED-E2E-03
    const sub = fc.subarray([...LIFECYCLE]);
    fc.assert(
      fc.property(sub, fc.nat(), fc.nat(), fc.constantFrom('FAILED', 'CANCELLED', 'BOGUS'), (s, a, b, extra) => {
        expect(isOrderedSubsequence(s, LIFECYCLE)).toBe(true);
        if (s.length >= 2) {
          const i = a % s.length;
          let j = b % s.length;
          if (i === j) j = (j + 1) % s.length;
          const swapped = [...s];
          [swapped[i], swapped[j]] = [swapped[j] as (typeof s)[number], swapped[i] as (typeof s)[number]];
          expect(isOrderedSubsequence(swapped, LIFECYCLE)).toBe(false);
        }
        if (s.length >= 1) {
          const rep = [...s];
          const k = a % s.length;
          rep.splice(k, 0, s[k] as (typeof s)[number]);
          expect(isOrderedSubsequence(rep, LIFECYCLE)).toBe(false);
        }
        const ins = [...s];
        ins.splice(b % (s.length + 1), 0, extra as never);
        expect(isOrderedSubsequence(ins, LIFECYCLE)).toBe(false);
      }),
    );
  });
});
