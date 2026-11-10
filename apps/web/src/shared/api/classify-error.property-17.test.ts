import { ERROR_CODES, ERROR_CODE_TABLE, type ErrorCode } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyErrorBody } from './classify-error';

// The WS-9 table, restated independently of the implementation.
const WS9: Readonly<Record<number, ErrorCode>> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  502: 'SERVICE_UNAVAILABLE',
  503: 'SERVICE_UNAVAILABLE',
  504: 'SERVICE_UNAVAILABLE',
};

const status = fc.integer({ min: 400, max: 599 });
const uuid = fc.uuid({ version: 4 });
const text = fc.stringMatching(/^[a-z][a-z ]{0,39}$/);

const validEnvelope = fc
  .record({ code: fc.constantFrom(...ERROR_CODES), message: text, correlationId: uuid })
  .map((e) => ({ ...e, retryable: ERROR_CODE_TABLE[e.code].retryable }));

const unknownCode = fc
  .stringMatching(/^[A-Z][A-Z_]{3,20}$/)
  .filter((c) => !ERROR_CODES.includes(c as ErrorCode));
const unknownEnvelope = fc.record({
  code: unknownCode,
  message: text,
  retryable: fc.boolean(),
  correlationId: fc.oneof(uuid, fc.constant('not-a-uuid')),
});

const otherBody = fc.oneof(
  fc.record({ message: text }),
  fc.constant(undefined),
  fc.constant(null),
  text,
  fc.constant([]),
  fc.record({ code: fc.constant('FORBIDDEN'), message: text, retryable: fc.constant(true) }),
);

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 17: Error bodies map to one envelope
  it('Property 17: Error bodies map to one envelope (Validates: Requirements 3.5, 5.6, 5.7, 6.5)', () => {
    fc.assert(
      fc.property(
        status,
        uuid,
        validEnvelope,
        unknownEnvelope,
        otherBody,
        (s, requestId, valid, unknown, other) => {
          // A valid envelope is returned as it is.
          const a = classifyErrorBody(s, valid, requestId);
          expect(a.envelope).toEqual(valid);
          expect(a.source).toBe('server');

          // An envelope-shaped body with an unknown code becomes UNKNOWN.
          const b = classifyErrorBody(s, unknown, requestId);
          expect(b.envelope).toEqual({
            code: 'UNKNOWN',
            correlationId: /^[0-9a-f-]{36}$/.test(unknown.correlationId)
              ? unknown.correlationId
              : requestId,
            retryable: false,
          });
          expect(b.source).toBe('server');

          // Anything else maps by status, with the request's Correlation_Id.
          const c = classifyErrorBody(s, other, requestId);
          const expectedCode = WS9[s] ?? 'INTERNAL_ERROR';
          expect(c.envelope.code).toBe(expectedCode);
          expect(c.envelope.correlationId).toBe(requestId);
          expect(c.envelope.retryable).toBe(ERROR_CODE_TABLE[expectedCode].retryable);
          expect(c.source).toBe('gateway');
        },
      ),
    );
  });

  it('Property 17 examples: recorded gateway bodies', () => {
    const id = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';
    expect(classifyErrorBody(401, { message: 'Unauthorized' }, id).envelope.code).toBe(
      'UNAUTHENTICATED',
    );
    const throttled = classifyErrorBody(429, { message: 'Too Many Requests' }, id);
    expect(throttled.envelope.code).toBe('RATE_LIMITED');
    expect(throttled.envelope.retryable).toBe(true);
  });
});
