// Feature: scenario-comparison, Property 1: The comparability gate is exact
import { COMPARABILITY_FIELDS } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';

describe('Property 1: The comparability gate is exact', () => {
  it('Validates: Requirements 3.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 16.5', () => {
    fc.assert(
      fc.property(comparisonInputArbitrary({ maxCandidates: 4 }), (input) => {
        const r = compareRuns(input.baseline, input.candidates);
        if ('rejected' in r) throw new Error('STREET_CHANGE never rejects');
        const sorted = input.candidates
          .map((c, k) => ({ c, f: input.flags[k] }))
          .sort((a, b) => (a.c.run.runId < b.c.run.runId ? -1 : 1));
        const expected = sorted.flatMap(({ c, f }) =>
          COMPARABILITY_FIELDS.flatMap((field) => {
            if (f?.[field] !== true) return [];
            const get = (s: typeof c): string | number =>
              field === 'sumoVersion' ? s.manifest.sumoVersion : s.run[field];
            return [
              {
                runId: c.run.runId,
                field,
                baselineValue: get(input.baseline),
                candidateValue: get(c),
              },
            ];
          }),
        );
        // Mismatches are exactly the differing Comparability_Fields, candidate then field order;
        // scenario, version, patch set and routability never count (3.2).
        expect(r.mismatches).toEqual(expected);
        expect(r.comparable).toBe(expected.length === 0);
      }),
    );
  });
});
