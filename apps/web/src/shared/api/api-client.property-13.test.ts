import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineEndpoint } from './define-endpoint';
import { createFakeFetch, createTestApi, jsonResponse } from './testing';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ALLOWED = new Set(['Authorization', 'X-Correlation-Id', 'Idempotency-Key', 'Content-Type']);

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 13: Every request carries the required headers
  it('Property 13: Every request carries the required headers (Validates: Requirements 5.3, 5.4, 5.5)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...METHODS),
        fc.boolean(),
        fc.option(fc.uuid({ version: 4 }), { nil: undefined }),
        fc.option(fc.uuid({ version: 4 }), { nil: undefined }),
        fc.stringMatching(/^[A-Za-z0-9._-]{8,40}$/),
        async (method, withBody, correlationId, idempotencyKey, token) => {
          const endpoint = defineEndpoint<{ a: number }, null>({
            id: 'test.endpoint',
            method,
            path: '/things/{thingId}',
            params: { thingId: z.string() },
            response: null,
            success: [204],
          });
          const { fetchFn, calls } = createFakeFetch(() => jsonResponse(204));
          const { client } = createTestApi({ fetchFn, token: () => token });
          const result = await client.send(endpoint, {
            params: { thingId: 'x' },
            ...(withBody ? { body: { a: 1 } } : {}),
            ...(correlationId === undefined ? {} : { correlationId }),
            ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
          });
          expect(result.ok).toBe(true);
          expect(calls).toHaveLength(1);
          const headers = calls[0]?.headers ?? {};
          expect(headers['Authorization']).toBe(`Bearer ${token}`);
          expect(headers['X-Correlation-Id']).toBe(correlationId ?? headers['X-Correlation-Id']);
          expect(headers['X-Correlation-Id']).toMatch(UUID_V4);
          if (WRITES.has(method)) {
            expect(headers['Idempotency-Key']).toBe(idempotencyKey ?? headers['Idempotency-Key']);
            expect(headers['Idempotency-Key']).toMatch(UUID_V4);
          } else {
            expect(headers).not.toHaveProperty('Idempotency-Key');
          }
          if (withBody) expect(headers['Content-Type']).toBe('application/json');
          else expect(headers).not.toHaveProperty('Content-Type');
          for (const name of Object.keys(headers)) expect(ALLOWED.has(name)).toBe(true);
        },
      ),
    );
  });
});
