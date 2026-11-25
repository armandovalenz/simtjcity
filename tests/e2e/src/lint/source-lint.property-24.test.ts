import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lintE2eSource } from './source-lint.js';

const allow = { testIds: new Set<string>() };
const filler = fc.array(fc.constantFrom('const a = 1;', 'await page.goto(url);', '// note', 'expect(x).toBe(1);', ''), { maxLength: 6 });

describe('Feature: integrated-e2e', () => {
  it('Property 24: Source lint locates forbidden waits and bare skips (Validates: Requirements 12.4, 12.10)', () => {
    // Feature: integrated-e2e, Property 24: Source lint locates forbidden waits and bare skips
    // @req REQ-INTEGRATED-E2E-12
    const bad = fc.constantFrom(
      ['await page.waitForTimeout(100);', 'E2E_LINT_WAIT'],
      ['await new Promise((r) => setTimeout(r, 50));', 'E2E_LINT_WAIT'],
      ['test.skip(cond);', 'E2E_LINT_SKIP_REASON'],
      ['test.fixme(true);', 'E2E_LINT_SKIP_REASON'],
      ['test.skip(cond, reasonVariable);', 'E2E_LINT_SKIP_REASON'],
    );
    fc.assert(
      fc.property(filler, filler, bad, (before, after, [stmt, rule]) => {
        const text = [...before, stmt, ...after].join('\n');
        const v = lintE2eSource('x.spec.ts', text, allow).filter((x) => x.rule === rule);
        expect(v).toHaveLength(1);
        expect(v[0]?.line).toBe(before.length + 1);
        // none for the clean version
        expect(lintE2eSource('x.spec.ts', [...before, ...after].join('\n'), allow)).toEqual([]);
        // a skip with a string reason is clean
        expect(lintE2eSource('x.spec.ts', "test.skip(cond, 'WHY');", allow)).toEqual([]);
      }),
    );
  });
});
