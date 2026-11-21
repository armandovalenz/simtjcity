import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyAxe } from './axe.js';

describe('Feature: integrated-e2e', () => {
  it('Property 15: Axe classification (Validates: Requirements 9.4, 9.5)', () => {
    // Feature: integrated-e2e, Property 15: Axe classification
    // @req REQ-INTEGRATED-E2E-09
    const violation = fc.record({
      id: fc.constantFrom('color-contrast', 'label', 'button-name', 'region'),
      impact: fc.constantFrom('minor', 'moderate', 'serious', 'critical', null, undefined),
      nodes: fc.array(fc.record({ target: fc.array(fc.constantFrom('#a', '.b', 'main'), { maxLength: 2 }) }), { maxLength: 3 }),
    });
    fc.assert(
      fc.property(fc.array(violation, { maxLength: 8 }), (vs) => {
        const r = classifyAxe({ violations: vs }, 'editor');
        expect(r.failed).toBe(vs.some((v) => v.impact === 'serious' || v.impact === 'critical'));
        expect(r.violations).toHaveLength(vs.length);
        r.violations.forEach((rv, i) => {
          expect(rv).toMatchObject({ view: 'editor', ruleId: vs[i]?.id, impact: vs[i]?.impact ?? null });
          expect(rv.targets).toEqual(vs[i]?.nodes.flatMap((n) => n.target));
        });
      }),
    );
  });
});
