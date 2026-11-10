// Feature: scenario-comparison, Property 8: The Kind_Classifier follows the D-14 rule
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEMAND_COMPARABILITY_FIELDS } from '../contract-gaps.js';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { classifyComparisonKind, differingFields } from './classify-kind.js';

describe('Property 8: The Kind_Classifier follows the D-14 rule', () => {
  it('Validates: Requirements 16.4, 16.1, 16.2, 16.3', () => {
    fc.assert(
      fc.property(comparisonInputArbitrary({ maxCandidates: 4 }), (input) => {
        input.candidates.forEach((c, k) => {
          const f = input.flags[k];
          if (!f) throw new Error('flag missing');
          const d = differingFields(input.baseline, c);
          // differingFields reports exactly the flagged fields, in list order.
          const expectedDiff = DEMAND_COMPARABILITY_FIELDS.filter((x) => f[x as keyof typeof f]);
          expect(d).toEqual(expectedDiff);
          const comparabilityDiff = d.filter((x) => x !== 'interventionsChecksum');
          const expected =
            comparabilityDiff.length === 0
              ? 'STREET_CHANGE'
              : comparabilityDiff.length === 1 &&
                  comparabilityDiff[0] === 'demandRevisionId' &&
                  !d.includes('interventionsChecksum')
                ? 'DEMAND'
                : 'INCOMPARABLE';
          expect(classifyComparisonKind(input.baseline, c)).toBe(expected);
        });
      }),
    );
  });
});
