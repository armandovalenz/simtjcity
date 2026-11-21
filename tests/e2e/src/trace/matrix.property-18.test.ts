import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reqIdArb, requirementDefsArb, testFilePathArb } from '../testing-arbitraries.js';
import { buildTraceMatrix } from './matrix.js';
import { renderMatrixJson, renderMatrixMd } from './render.js';

describe('Feature: integrated-e2e', () => {
  it('Property 18: Trace_Matrix determinism and order (Validates: Requirements 10.3, 10.7)', () => {
    // Feature: integrated-e2e, Property 18: Trace_Matrix determinism and order
    // @req REQ-INTEGRATED-E2E-10
    const tag = fc.record({ reqId: reqIdArb, file: testFilePathArb, line: fc.nat(100), testName: fc.option(fc.constantFrom('a', 'b', 'c'), { nil: null }) });
    fc.assert(
      fc.property(requirementDefsArb, fc.array(tag, { maxLength: 15 }), fc.integer(), (defs, tags, seed) => {
        const a = buildTraceMatrix(defs, tags).matrix;
        const shuffle = <T,>(xs: readonly T[]): T[] => [...xs].sort((x, y) => ((JSON.stringify(x).length * 31 + seed) % 7) - ((JSON.stringify(y).length * 17 + seed) % 7)).reverse();
        const b = buildTraceMatrix(shuffle(defs), shuffle(tags)).matrix;
        expect(renderMatrixJson(a)).toBe(renderMatrixJson(b));
        expect(renderMatrixMd(a)).toBe(renderMatrixMd(b));
        const ids = a.requirements.map((r) => r.id);
        expect(ids).toEqual([...ids].sort());
        for (const r of a.requirements) {
          const files = r.tests.map((t) => t.file);
          expect(files).toEqual([...files].sort());
          // each tag once
          expect(new Set(r.tests.map((t) => `${t.file}|${String(t.name)}`)).size).toBe(r.tests.length);
        }
        const json = renderMatrixJson(a);
        expect(json.endsWith('\n') && !json.includes('\r')).toBe(true);
        expect(renderMatrixMd(a)).not.toMatch(/\d{4}-\d{2}-\d{2}T|\/Users\//);
      }),
    );
  });
});
