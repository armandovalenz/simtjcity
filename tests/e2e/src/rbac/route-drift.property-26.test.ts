import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pathTemplateArb } from '../testing-arbitraries.js';
import { diffRoutes, normalizeRouteKey } from './route-drift.js';


describe('Feature: integrated-e2e', () => {
  it('Property 26: Route catalog validation and drift (Validates: Requirements 13.2, 13.3)', () => {
    // Feature: integrated-e2e, Property 26: Route catalog validation and drift
    // @req REQ-INTEGRATED-E2E-13
    fc.assert(
      fc.property(
        fc.array(fc.record({ method: fc.constantFrom('GET', 'POST', 'DELETE'), pathTemplate: pathTemplateArb }), { maxLength: 8 }),
        fc.array(fc.record({ method: fc.constantFrom('GET', 'POST', 'DELETE'), pathTemplate: pathTemplateArb }), { maxLength: 8 }),
        (a, b) => {
          const d = diffRoutes(a, b);
          const ka = new Set(a.map((r) => normalizeRouteKey(r.method, r.pathTemplate)));
          const kb = new Set(b.map((r) => normalizeRouteKey(r.method, r.pathTemplate)));
          const expected = new Set([...ka].filter((k) => !kb.has(k)).concat([...kb].filter((k) => !ka.has(k))));
          expect(new Set(d.map((x) => normalizeRouteKey(x.method, x.pathTemplate)))).toEqual(expected);
          expect(diffRoutes(a, a)).toEqual([]);
          // parameter renames never drift
          expect(diffRoutes(a, a.map((r) => ({ ...r, pathTemplate: r.pathTemplate.replace(/\{\w+\}/g, '{z}') })))).toEqual([]);
        },
      ),
    );
  });
});
