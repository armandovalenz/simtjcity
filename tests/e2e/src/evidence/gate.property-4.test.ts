import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeGateVerdict, type TestStatus } from './gate.js';

const status = fc.constantFrom<TestStatus>('passed', 'failed', 'skipped', 'flaky', 'quarantined');
describe('Feature: integrated-e2e', () => {
  it('Property 4: Gate verdict (Validates: Requirements 1.10, 11.8, 12.9)', () => {
    // Feature: integrated-e2e, Property 4: Gate verdict
    // @req REQ-INTEGRATED-E2E-11
    fc.assert(
      fc.property(fc.constantFrom('local-fixture', 'cloud' as const), fc.option(fc.constant('E2E_ENV_NOT_ALLOWED'), { nil: null }), fc.dictionary(fc.stringMatching(/^[a-z]{1,6}$/), status), (mode, abortCode, rec) => {
        const m = new Map(Object.entries(rec));
        const v = computeGateVerdict({ mode: mode, abortCode, sliceTests: m });
        const met = mode === 'cloud' && abortCode === null && m.size > 0 && [...m.values()].every((s) => s === 'passed');
        expect(v.verdict).toBe(met ? 'MET' : 'NOT_MET');
        if (!met) expect(v.reasons.length).toBeGreaterThan(0);
        if (mode !== 'cloud') expect(v.reasons).toContain('CLOUD_SLICE_NOT_RUN');
        for (const [id, s] of m) {
          if (s === 'quarantined') expect(v.reasons).toContain(`SLICE_QUARANTINED:${id}`);
          if (s === 'failed') expect(v.reasons).toContain(`SLICE_FAILED:${id}`);
        }
      }),
    );
  });
});
