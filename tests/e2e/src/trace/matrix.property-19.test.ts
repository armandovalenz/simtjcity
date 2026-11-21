import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reqIdArb, requirementDefsArb, testFilePathArb } from '../testing-arbitraries.js';
import { buildTraceMatrix } from './matrix.js';

describe('Feature: integrated-e2e', () => {
  it('Property 19: Trace gating (Validates: Requirements 10.4, 10.5)', () => {
    // Feature: integrated-e2e, Property 19: Trace gating
    // @req REQ-INTEGRATED-E2E-10
    const tag = fc.record({ reqId: reqIdArb, file: testFilePathArb, line: fc.nat(100), testName: fc.constant<string | null>('t') });
    fc.assert(
      fc.property(requirementDefsArb, fc.array(tag, { maxLength: 15 }), (defs, tags) => {
        const { unmappedP0, unknownTags } = buildTraceMatrix(defs, tags);
        const known = new Set(defs.map((d) => d.id));
        const tagged = new Set(tags.filter((t) => known.has(t.reqId)).map((t) => t.reqId));
        expect([...unmappedP0].sort()).toEqual(defs.filter((d) => d.priority === 'P0' && !tagged.has(d.id)).map((d) => d.id).sort());
        expect(unknownTags).toEqual(tags.filter((t) => !known.has(t.reqId)));
      }),
    );
  });
});
