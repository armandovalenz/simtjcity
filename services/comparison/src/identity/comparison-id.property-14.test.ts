// Feature: scenario-comparison, Property 14: comparisonId depends only on the Input_Set
import { ID_PATTERNS } from '@simtj/contracts';
import { projectIdArbitrary, runIdArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildInputSet, deriveComparisonId } from './comparison-id.js';

const requestArb = fc
  .tuple(
    projectIdArbitrary,
    fc.uniqueArray(runIdArbitrary, { minLength: 2, maxLength: 5 }),
    fc.constantFrom('STREET_CHANGE', 'DEMAND', undefined),
  )
  .map(([projectId, ids, kind]) => ({
    projectId,
    baselineRunId: ids[0] as string,
    comparisonRunIds: ids.slice(1),
    ...(kind === undefined ? {} : { comparisonKind: kind }),
  }));

describe('Property 14: comparisonId depends only on the Input_Set', () => {
  it('Validates: Requirements 6.1', () => {
    fc.assert(
      fc.property(requestArb, fc.boolean(), fc.nat(), (req, requireComparable, rot) => {
        const id = deriveComparisonId(buildInputSet(req));
        expect(id).toMatch(ID_PATTERNS.cmp);
        // Order of candidates and requireComparable do not matter.
        const k = rot % req.comparisonRunIds.length;
        const rotated = [...req.comparisonRunIds.slice(k), ...req.comparisonRunIds.slice(0, k)];
        expect(
          deriveComparisonId(
            buildInputSet({ ...req, comparisonRunIds: rotated, requireComparable }),
          ),
        ).toBe(id);
        // Every Input_Set member matters.
        const kind = req.comparisonKind === 'DEMAND' ? 'STREET_CHANGE' : 'DEMAND';
        expect(deriveComparisonId(buildInputSet({ ...req, comparisonKind: kind }))).not.toBe(id);
        expect(
          deriveComparisonId(
            buildInputSet({
              ...req,
              baselineRunId: req.comparisonRunIds[0] as string,
              comparisonRunIds: [req.baselineRunId, ...req.comparisonRunIds.slice(1)],
            }),
          ),
        ).not.toBe(id);
        expect(
          deriveComparisonId(
            buildInputSet({
              ...req,
              projectId: `${req.projectId.slice(0, -1)}${req.projectId.endsWith('a') ? 'b' : 'a'}`,
            }),
          ),
        ).not.toBe(id);
        expect(
          deriveComparisonId(
            buildInputSet({
              ...req,
              comparisonRunIds: req.comparisonRunIds.slice(1).length
                ? req.comparisonRunIds.slice(1)
                : [req.baselineRunId],
            }),
          ),
        ).not.toBe(id);
      }),
    );
  });
});
