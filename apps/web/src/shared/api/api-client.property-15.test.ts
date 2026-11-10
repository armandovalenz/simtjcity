import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { defineEndpoint } from './define-endpoint';
import { MAX_RETRIES, retryDelayMs } from './retry';
import { createFakeFetch, createTestApi, jsonResponse } from './testing';

const CORRELATION_ID = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';

type Failure =
  'network' | 'gateway429' | 'gateway503' | 'envelopeRetryable' | 'forbidden' | 'badRequest';
const RETRYABLE: readonly Failure[] = ['network', 'gateway429', 'gateway503', 'envelopeRetryable'];

function failureResponse(kind: Failure): Response {
  switch (kind) {
    case 'network':
      throw new TypeError('Failed to fetch');
    case 'gateway429':
      return jsonResponse(429, { message: 'Too Many Requests' });
    case 'gateway503':
      return jsonResponse(503, { message: 'Service Unavailable' });
    case 'envelopeRetryable':
      return jsonResponse(503, {
        code: 'SERVICE_UNAVAILABLE',
        message: 'server text',
        correlationId: CORRELATION_ID,
        retryable: true,
      });
    case 'forbidden':
      return jsonResponse(403, { message: 'Forbidden' });
    case 'badRequest':
      return jsonResponse(400, {});
  }
}

const unit = fc.double({ min: 0, max: 0.999999, noNaN: true });

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 15: Retries follow the envelope's `retryable` flag with bounded full jitter
  it("Property 15: Retries follow the envelope's retryable flag with bounded full jitter (Validates: Requirements 5.5, 5.6, 5.7)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'>(
          'GET',
          'POST',
          'PUT',
          'PATCH',
          'DELETE',
        ),
        fc.constantFrom(...RETRYABLE),
        fc.constantFrom<Failure>('forbidden', 'badRequest'),
        fc.integer({ min: 0, max: 6 }),
        fc.array(unit, { minLength: 3, maxLength: 3 }),
        async (method, retryableKind, finalKind, failuresBeforeEnd, randoms) => {
          const endpoint = defineEndpoint<undefined, null>({
            id: 'test.endpoint',
            method,
            path: '/things',
            response: null,
            success: [204],
          });

          // Case A: retryable failures, then success (or exhaustion).
          const a = createFakeFetch((_call, i) =>
            i < failuresBeforeEnd ? failureResponse(retryableKind) : jsonResponse(204),
          );
          let r = 0;
          const apiA = createTestApi({ fetchFn: a.fetchFn, random: () => randoms[r++ % 3] ?? 0 });
          const resultA = await apiA.client.send(endpoint, { correlationId: CORRELATION_ID });
          const exhausted = failuresBeforeEnd > MAX_RETRIES;
          expect(a.calls).toHaveLength(exhausted ? MAX_RETRIES + 1 : failuresBeforeEnd + 1);
          expect(resultA.ok).toBe(!exhausted);
          expect(apiA.sleeps).toHaveLength(Math.min(failuresBeforeEnd, MAX_RETRIES));
          apiA.sleeps.forEach((ms, i) => {
            expect(ms).toBe(retryDelayMs(i as 0 | 1 | 2, () => randoms[i] ?? 0));
            expect(ms).toBeGreaterThanOrEqual(0);
            expect(ms).toBeLessThan(500 * 2 ** i);
          });
          // One request keeps one Correlation_Id and one Idempotency-Key across its retries.
          expect(new Set(a.calls.map((c) => c.headers['X-Correlation-Id'])).size).toBe(1);
          expect(new Set(a.calls.map((c) => c.headers['Idempotency-Key'])).size).toBe(1);
          expect(apiA.logger.entries.some((e) => e.event === 'API_RETRY_EXHAUSTED')).toBe(
            exhausted,
          );

          // Case B: a non-retryable failure returns at once.
          const b = createFakeFetch(() => failureResponse(finalKind));
          const apiB = createTestApi({ fetchFn: b.fetchFn });
          const resultB = await apiB.client.send(endpoint);
          expect(b.calls).toHaveLength(1);
          expect(apiB.sleeps).toEqual([]);
          expect(resultB.ok).toBe(false);
        },
      ),
    );
  });
});
