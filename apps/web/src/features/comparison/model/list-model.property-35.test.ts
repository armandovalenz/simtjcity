// @vitest-environment node
import { type ComparisonListResponse } from '@simtj/contracts';
import { comparisonListResponseArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildListRows } from './list-model';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 35: List rows show the stored summary
  it('Property 35: List rows show the stored summary (Validates: Requirements 13.7, 16.21)', () => {
    fc.assert(
      fc.property(comparisonListResponseArbitrary, (page: ComparisonListResponse) => {
        const rows = buildListRows(page, 'prj-abc');
        expect(rows).toHaveLength(page.items.length);
        page.items.forEach((item, i) => {
          const row = rows[i];
          expect(row?.comparisonId).toBe(item.comparisonId);
          expect(row?.createdAt).toBe(item.createdAt);
          expect(row?.baselineRunId).toBe(item.baselineRunId);
          expect(row?.candidateRunIds).toEqual(item.comparisonRunIds);
          expect(row?.candidateCount).toBe(item.comparisonRunIds.length);
          expect(row?.comparable).toBe(item.comparable);
          expect(row?.demand).toBe(item.comparisonKind === 'DEMAND');
          expect(row?.href).toBe(`/projects/prj-abc/comparisons/${item.comparisonId}`);
        });
      }),
    );
  });
});
