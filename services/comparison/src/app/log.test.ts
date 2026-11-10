import { describe, expect, it } from 'vitest';
import { buildRequestLog, hashSubject } from './log.js';

const base = {
  requestId: 'req-1',
  correlationId: '4b0e8c1a-0000-4000-8000-000000000001',
  route: 'POST /comparisons' as const,
  durationMs: 12,
  status: 500,
  callerSub: '11111111-2222-4333-8444-555555555555',
  callerRole: 'simtj-scenario-runner' as const,
};

describe('request log', () => {
  it('hashSubject is sha256: plus 16 hex characters and never the subject', () => {
    const h = hashSubject(base.callerSub);
    expect(h).toMatch(/^sha256:[0-9a-f]{16}$/);
    expect(h).not.toContain(base.callerSub);
  });
  it('a failed-run line carries the runId and the failed check but no metric value', () => {
    const line = buildRequestLog({
      ...base,
      failureCategory: 'RUN_ARTIFACT_INVALID',
      failedCheck: 'METRICS_CHECKSUM',
      failedRunId: 'run-01aaaaaaaaaaaaaaaaaaaaaaaa',
      meanTravelTimeSeconds: 312.4,
    });
    expect(line.failedCheck).toBe('METRICS_CHECKSUM');
    expect(line.failedRunId).toBe('run-01aaaaaaaaaaaaaaaaaaaaaaaa');
    expect(JSON.stringify(line)).not.toContain('312.4');
  });
  it('drops a token, a body and the raw subject', () => {
    const line = buildRequestLog({
      ...base,
      authorization: 'Bearer abc',
      body: '{"x":1}',
      sub: base.callerSub,
    });
    expect(JSON.stringify(line)).not.toContain('Bearer');
    expect(JSON.stringify(line)).not.toContain('"x":1');
    expect(JSON.stringify(line)).not.toContain(base.callerSub);
  });
});
