import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildAbortEvidence, buildEvidence } from './builder.js';
import { EvidenceSchema } from './model.js';

const uuid4 = fc.uuid({ version: 4 }).map((u) => `e2e-${u}`);
const base = fc.record({
  e2eRunId: uuid4,
  mode: fc.constantFrom('local-fixture' as const, 'cloud' as const),
  environment: fc.constantFrom('local' as const, 'dev' as const),
  commitSha: fc.stringMatching(/^[0-9a-f]{7,40}$/),
  startedAt: fc.constant('2026-01-05T15:00:00.000Z'),
  endedAt: fc.constant('2026-01-05T15:10:00.000Z'),
});

describe('Feature: integrated-e2e', () => {
  it('Property 21: Evidence is always complete (Validates: Requirements 11.1)', () => {
    // Feature: integrated-e2e, Property 21: Evidence is always complete
    // @req REQ-INTEGRATED-E2E-11
    fc.assert(
      fc.property(base, fc.constantFrom('E2E_ENV_NOT_ALLOWED', 'E2E_LOCAL_CREDENTIALS_PRESENT', null), fc.boolean(), (b, abort, withTest) => {
        const e = abort === null
          ? buildEvidence({ ...b, gate: { verdict: 'NOT_MET', reasons: ['CLOUD_SLICE_NOT_RUN'] }, tests: withTest ? [{ testId: 'a::b', project: 'checks', status: 'passed', reason: null, attempts: ['passed'], reqIds: [] }] : [] })
          : buildAbortEvidence(b, abort);
        expect(EvidenceSchema.safeParse(e).success).toBe(true);
        for (const k of ['e2eRunId', 'mode', 'commitSha', 'environment', 'startedAt', 'endedAt', 'g6'] as const) expect(e[k]).toBeDefined();
        if (abort !== null) {
          expect(e.tests).toEqual([]);
          expect(e.slice).toBeNull();
          expect(e.g6).toEqual({ verdict: 'NOT_MET', reasons: [abort] });
        }
      }),
    );
  });
  it('rejects an invalid run ID', () => {
    expect(() => buildEvidence({ e2eRunId: 'run-1', mode: 'local-fixture', environment: 'local', commitSha: 'abc1234', startedAt: 'a', endedAt: 'b', gate: { verdict: 'NOT_MET', reasons: [] } })).toThrow();
  });
});
