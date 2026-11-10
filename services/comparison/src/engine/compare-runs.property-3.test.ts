// Feature: scenario-comparison, Property 3: Swapping baseline and candidate negates every delta
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary, NO_DIFF } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';

const FLIP = { IMPROVED: 'REGRESSED', REGRESSED: 'IMPROVED', UNCHANGED: 'UNCHANGED' } as const;

describe('Property 3: Swapping baseline and candidate negates every delta', () => {
  it('Validates: Requirements 5.8', () => {
    fc.assert(
      fc.property(
        comparisonInputArbitrary({ maxCandidates: 1, flags: fc.constant(NO_DIFF) }),
        (input) => {
          const candidate = input.candidates[0];
          if (!candidate) throw new Error('no candidate');
          const fwd = compareRuns(input.baseline, [candidate]);
          const rev = compareRuns(candidate, [input.baseline]);
          if ('rejected' in fwd || 'rejected' in rev) throw new Error('unexpected rejection');
          expect(fwd.comparable && rev.comparable).toBe(true);
          expect(rev.deltas).toHaveLength(fwd.deltas.length);
          fwd.deltas.forEach((d, i) => {
            const s = rev.deltas[i];
            if (!s) throw new Error('missing');
            expect(s.metric).toBe(d.metric);
            // Exact negation under IEEE round-to-nearest; zero stays +0.
            expect(Object.is(s.delta, d.delta === 0 ? 0 : -d.delta)).toBe(true);
            expect(s.outcome).toBe(FLIP[d.outcome]);
            expect(s.baseline).toBe(d.candidate);
            expect(s.candidate).toBe(d.baseline);
          });
        },
      ),
    );
  });
});
