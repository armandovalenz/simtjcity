// Feature: scenario-comparison, Property 15: Invalid create bodies fail at the right path
import { MAX_COMPARISON_RUNS } from '@simtj/contracts';
import { projectIdArbitrary, runIdArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateCreateRequest } from './validate-create.js';

const validBody = fc
  .tuple(
    projectIdArbitrary,
    fc.uniqueArray(runIdArbitrary, { minLength: 2, maxLength: MAX_COMPARISON_RUNS + 1 }),
  )
  .map(([projectId, ids]) => ({
    projectId,
    baselineRunId: ids[0] as string,
    comparisonRunIds: ids.slice(1),
  }));

describe('Property 15: Invalid create bodies fail at the right path', () => {
  it('Validates: Requirements 1.2, 1.3, 1.4', () => {
    fc.assert(
      fc.property(
        validBody,
        fc.constantFrom('deltas', 'comparable', 'ownerId', 'createdBy', 'role'),
        fc.nat({ max: 3 }),
        (body, extra, k) => {
          // A valid body passes, and candidates come back sorted.
          const ok = validateCreateRequest(body);
          expect(ok.ok).toBe(true);
          if (ok.ok) expect([...ok.sortedCandidateIds]).toEqual([...body.comparisonRunIds].sort());
          // An undeclared field fails at its own path.
          const und = validateCreateRequest({ ...body, [extra]: true });
          expect(!und.ok && und.fieldErrors).toEqual([
            {
              path: `/${extra}`,
              code: 'UNDECLARED_PROPERTY',
              message: expect.any(String) as string,
            },
          ]);
          // Count bounds fail at /comparisonRunIds.
          const none = validateCreateRequest({ ...body, comparisonRunIds: [] });
          expect(!none.ok && none.fieldErrors.map((e) => e.path)).toEqual(['/comparisonRunIds']);
          const filler = Array.from({ length: MAX_COMPARISON_RUNS + 1 }, () => body.baselineRunId);
          const many = validateCreateRequest({ ...body, comparisonRunIds: filler });
          expect(!many.ok && many.fieldErrors.map((e) => e.path)).toEqual(['/comparisonRunIds']);
          // A repeat or the baseline is DUPLICATE at the index the user sent.
          const at = k % body.comparisonRunIds.length;
          const withBaseline = body.comparisonRunIds.map((id, i) =>
            i === at ? body.baselineRunId : id,
          );
          const dupBase = validateCreateRequest({ ...body, comparisonRunIds: withBaseline });
          expect(!dupBase.ok && dupBase.fieldErrors).toEqual([
            {
              path: `/comparisonRunIds/${String(at)}`,
              code: 'DUPLICATE',
              message: expect.any(String) as string,
            },
          ]);
          const first = body.comparisonRunIds[0] as string;
          const repeated = [...body.comparisonRunIds, first].slice(0, MAX_COMPARISON_RUNS);
          if (repeated.length === body.comparisonRunIds.length) return;
          const dupRepeat = validateCreateRequest({ ...body, comparisonRunIds: repeated });
          expect(!dupRepeat.ok && dupRepeat.fieldErrors.map((e) => e.path)).toEqual([
            `/comparisonRunIds/${String(repeated.length - 1)}`,
          ]);
        },
      ),
    );
  });
});
