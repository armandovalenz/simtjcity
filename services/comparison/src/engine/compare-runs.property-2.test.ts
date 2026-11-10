// Feature: scenario-comparison, Property 2: Incomparable inputs produce no deltas
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';

describe('Property 2: Incomparable inputs produce no deltas', () => {
  it('Validates: Requirements 3.8, 3.5', () => {
    fc.assert(
      fc.property(comparisonInputArbitrary({ maxCandidates: 4 }), (input) => {
        const r = compareRuns(input.baseline, input.candidates);
        if ('rejected' in r) throw new Error('unexpected rejection');
        if (r.comparable) return;
        expect(r.deltas).toEqual([]);
        expect(r.mismatches.length).toBeGreaterThan(0);
        // Provenance still names every run, so the disclosure is traceable (7.2).
        expect(r.provenance).toHaveLength(input.candidates.length + 1);
        // No metric value of an incomparable pair is placed anywhere in the output.
        expect(JSON.stringify(r)).not.toContain('"delta"');
      }),
    );
  });
});
