import { describe, expect, it } from 'vitest';
import { isTestFile } from './requirements.js';

// @req REQ-INTEGRATED-E2E-10
describe('isTestFile', () => {
  it('keeps test files and drops excluded trees', () => {
    expect(isTestFile('packages/a/src/x.test.ts')).toBe(true);
    expect(isTestFile('tests/e2e/slice/mvp-exit.spec.ts')).toBe(true);
    expect(isTestFile('services/agents/planning/tests/test_x.py')).toBe(true);
    expect(isTestFile('node_modules/p/x.test.ts')).toBe(false);
    expect(isTestFile('services/y/.venv/lib/test_z.py')).toBe(false);
    expect(isTestFile('tests/e2e/.output/a.spec.ts')).toBe(false);
    expect(isTestFile('src/x.ts')).toBe(false);
  });
});
