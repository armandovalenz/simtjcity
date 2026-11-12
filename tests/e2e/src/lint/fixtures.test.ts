import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lintE2eSource, parseSelectorAllowances, type LintRule } from './source-lint.js';

const read = (n: string): string => readFileSync(fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url)), 'utf8');
const allow = { testIds: parseSelectorAllowances(readFileSync(fileURLToPath(new URL('../../config/selectors.md', import.meta.url)), 'utf8')) };

const cases: ReadonlyArray<[string, LintRule, string]> = [
  ['wait', 'E2E_LINT_WAIT', 'x.spec.ts'],
  ['skip', 'E2E_LINT_SKIP_REASON', 'x.spec.ts'],
  ['seed', 'E2E_LINT_SEED', 'x.spec.ts'],
  ['duration', 'E2E_LINT_DURATION', 'x.spec.ts'],
  ['testid', 'E2E_LINT_TESTID', 'x.spec.ts'],
  ['sessiond', 'E2E_LINT_SESSION_D', 'slice/mvp-exit.spec.ts'],
  ['pointer', 'E2E_LINT_POINTER', 'a11y/keyboard-path.spec.ts'],
];

// @req REQ-INTEGRATED-E2E-12
describe('source lint fixtures', () => {
  it.each(cases)('rule %s: failing fixture reports %s with file:line, passing fixture is clean', (name, rule, file) => {
    const fail = lintE2eSource(file, read(`${name}.fail.txt`), allow);
    expect(fail.map((v) => v.rule)).toContain(rule);
    expect(fail[0]?.file).toBe(file);
    expect(fail[0]?.line).toBe(1);
    expect(lintE2eSource(file, read(`${name}.pass.txt`), allow)).toEqual([]);
  });
  it('pointer rule applies only to keyboard-only files', () => {
    expect(lintE2eSource('negative/x.spec.ts', read('pointer.fail.txt'), allow)).toEqual([]);
  });
});
