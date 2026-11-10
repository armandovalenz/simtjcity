// Feature: scenario-comparison, Property 26: Log lines carry only allowlisted fields
import { uuidArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildRequestLog, REQUEST_LOG_KEYS } from './log.js';

describe('Property 26: Log lines carry only allowlisted fields', () => {
  it('Validates: Requirements 12.5', () => {
    fc.assert(
      fc.property(
        uuidArbitrary,
        uuidArbitrary,
        fc.dictionary(
          fc.string({ minLength: 1, maxLength: 12 }),
          fc.string({ minLength: 8, maxLength: 24 }),
          { maxKeys: 8 },
        ),
        fc.string({ minLength: 12, maxLength: 40 }),
        (sub, correlationId, extras, secret) => {
          const input = {
            requestId: 'req',
            correlationId,
            route: 'GET /comparisons/{comparisonId}' as const,
            durationMs: 1,
            status: 200,
            callerSub: sub,
            callerRole: null,
            ...extras,
            token: secret,
            body: secret,
            metricValue: secret,
          };
          const line = buildRequestLog(input);
          for (const key of Object.keys(line))
            expect(REQUEST_LOG_KEYS as readonly string[]).toContain(key);
          expect(line.callerSubjectHash).toMatch(/^sha256:[0-9a-f]{16}$/);
          if (sub !== correlationId) expect(JSON.stringify(line)).not.toContain(sub);
          expect(Object.hasOwn(line, 'token')).toBe(false);
          expect(Object.hasOwn(line, 'body')).toBe(false);
          expect(Object.hasOwn(line, 'metricValue')).toBe(false);
        },
      ),
    );
  });
});
