import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lintQuarantine } from './quarantine-lint.js';

const commit = '2026-02-01T00:00:00Z';
describe('Feature: integrated-e2e', () => {
  it('Property 25: Quarantine lint (Validates: Requirements 12.8)', () => {
    // Feature: integrated-e2e, Property 25: Quarantine lint
    // @req REQ-INTEGRATED-E2E-12
    fc.assert(
      fc.property(fc.option(fc.constant('qa-team'), { nil: undefined }), fc.option(fc.constant('https://issues.example.test/1'), { nil: undefined }), fc.integer({ min: 0, max: 40 }), (owner, issueUrl, ageDays) => {
        const addedOn = new Date(Date.parse(commit) - ageDays * 86_400_000).toISOString();
        const probs = lintQuarantine({ entries: [{ testId: 't', ...(owner !== undefined ? { owner } : {}), ...(issueUrl !== undefined ? { issueUrl } : {}), addedOn }] }, commit).map((p) => p.rule).sort();
        const expected = [
          ...(owner === undefined ? ['E2E_LINT_QUARANTINE_OWNER'] : []),
          ...(issueUrl === undefined ? ['E2E_LINT_QUARANTINE_ISSUE'] : []),
          ...(ageDays > 14 ? ['E2E_LINT_QUARANTINE_EXPIRED'] : []),
        ].sort();
        expect(probs).toEqual(expected);
      }),
    );
  });
});
