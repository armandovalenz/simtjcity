import { describe, expect, it } from 'vitest';
import {
  buildAuthorizerLogLine,
  buildPublishFailureLogLine,
  sanitizeLogValue,
  userRef,
  AUTHORIZER_LOG_FIELDS,
} from './log.js';

const SUB = '123e4567-e89b-12d3-a456-426614174000';

describe('log builders', () => {
  it('logs an allow line with ALLOWED and a userRef', () => {
    const line = buildAuthorizerLogLine(
      {
        event: 'authorizer.decision',
        runId: 'run-1',
        decision: 'allow',
        reason: 'ALLOWED',
        durationMs: 12,
        userRef: userRef(SUB),
        connectionId: 'abc',
      },
      ['tok', SUB],
    );
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed['reason']).toBe('ALLOWED');
    expect(parsed['userRef']).toMatch(/^[0-9a-f]{12}$/);
    expect(
      Object.keys(parsed).every((k) => (AUTHORIZER_LOG_FIELDS as readonly string[]).includes(k)),
    ).toBe(true);
    expect(line).not.toContain(SUB);
  });
  it('redacts a token passed as runId, and unknown fields are dropped', () => {
    const jwt = 'aaa.bbb.ccc';
    const line = buildAuthorizerLogLine({ runId: jwt, extra: 'x' } as never, [jwt]);
    expect(JSON.parse(line)).toEqual({ runId: '[REDACTED]' });
  });
  it('redacts a secret even in a UUID-typed field', () => {
    const line = buildAuthorizerLogLine({ connectionId: SUB }, [SUB]);
    expect(JSON.parse(line)).toEqual({ connectionId: '[REDACTED]' });
  });
  it('keeps a UUID only in correlationId', () => {
    expect(sanitizeLogValue(SUB, 'correlationId')).toBe(SUB);
    expect(sanitizeLogValue(SUB, 'runId')).toBe('[REDACTED]');
    expect(sanitizeLogValue('me@example.com', 'x')).toBe('[REDACTED]');
    expect(sanitizeLogValue('a'.repeat(300))).toHaveLength(256);
  });
  it('builds a publish failure line with keys in declared order', () => {
    const line = buildPublishFailureLogLine({
      code: 'PUBLISH_FAILED',
      runId: 'run-1',
      attempts: 3,
    });
    expect(Object.keys(JSON.parse(line) as object)).toEqual(['runId', 'code', 'attempts']);
  });
});
