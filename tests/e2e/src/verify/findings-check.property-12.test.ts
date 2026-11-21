import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkFindings } from './findings-check.js';

describe('Feature: integrated-e2e', () => {
  it('Property 12: Findings cite delta entries (Validates: Requirements 4.5, 4.6)', () => {
    // Feature: integrated-e2e, Property 12: Findings cite delta entries
    // @req REQ-INTEGRATED-E2E-04
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e4, noNaN: true }), fc.double({ min: 0, max: 1e4, noNaN: true }), (b, c) => {
        const row = { metric: 'meanTravelTimeSeconds', candidateRunId: 'run-c', baseline: b, candidate: c, delta: c - b };
        const f = { ...row, evidenceRunIds: ['run-b', 'run-c'] };
        expect(checkFindings([f], [row], 'run-b', ['run-c']).ok).toBe(true);
        expect(checkFindings([{ ...f, delta: f.delta + 1 }], [row], 'run-b', ['run-c']).problems).toEqual(['findings[0]']);
        expect(checkFindings([{ ...f, evidenceRunIds: ['run-z'] }], [row], 'run-b', ['run-c']).code).toBe('E2E_FINDINGS_MISMATCH');
      }),
    );
  });
});
