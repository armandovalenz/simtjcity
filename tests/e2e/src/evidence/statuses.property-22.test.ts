import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyTestStatus, overallResult } from './statuses.js';

describe('Feature: integrated-e2e', () => {
  it('Property 22: Test status classification (Validates: Requirements 11.4, 12.6, 12.7)', () => {
    // Feature: integrated-e2e, Property 22: Test status classification
    // @req REQ-INTEGRATED-E2E-12
    fc.assert(
      fc.property(fc.array(fc.boolean().map((passed) => ({ passed })), { minLength: 1, maxLength: 2 }), fc.boolean(), fc.option(fc.string(), { nil: undefined }), (attempts, quarantined, skipReason) => {
        const c = classifyTestStatus({ attempts, quarantined, ...(skipReason !== undefined ? { skipReason } : {}) });
        const last = attempts[attempts.length - 1]?.passed === true;
        const expected = quarantined ? 'quarantined' : skipReason !== undefined ? 'skipped' : last ? (attempts.length > 1 ? 'flaky' : 'passed') : 'failed';
        expect(c.status).toBe(expected);
        if (c.status !== 'passed') expect((c.reason ?? '').length).toBeGreaterThan(0);
        expect(overallResult([c])).toBe(c.status === 'failed' ? 'failed' : 'passed');
      }),
    );
  });
});
