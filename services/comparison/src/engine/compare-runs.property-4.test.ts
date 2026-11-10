// Feature: scenario-comparison, Property 4: The engine is deterministic and ignores candidate order
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';

describe('Property 4: The engine is deterministic and ignores candidate order', () => {
  it('Validates: Requirements 5.9', () => {
    fc.assert(
      fc.property(comparisonInputArbitrary({ maxCandidates: 4 }), fc.nat(), (input, rot) => {
        const before = structuredClone(input);
        const once = compareRuns(input.baseline, input.candidates);
        const again = compareRuns(input.baseline, input.candidates);
        const k = rot % input.candidates.length;
        const rotated = [...input.candidates.slice(k), ...input.candidates.slice(0, k)];
        const reversed = [...input.candidates].reverse();
        // toEqual, not canonicalJson: a denormal baseline legitimately yields an infinite
        // deltaPercent (design R-07), which the service rejects before it serialises.
        expect(again).toEqual(once);
        expect(compareRuns(input.baseline, rotated)).toEqual(once);
        expect(compareRuns(input.baseline, reversed)).toEqual(once);
        // Inputs are never mutated.
        expect(input.baseline).toEqual(before.baseline);
        expect(input.candidates).toEqual(before.candidates);
      }),
    );
  });
});
