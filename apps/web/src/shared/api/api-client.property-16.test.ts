import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import exampleProject from '../../../../../packages/contracts/fixtures/valid/project/1.0.0/example-project.json';
import { createFakeFetch, createTestApi, jsonResponse } from './testing';
import { projectsCreate } from './shell-endpoints';

const CORRELATION_ID = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';
type Json = Record<string, unknown>;

const invalidRequest = fc.oneof(
  fc.constant({}),
  fc.record({ name: fc.integer() }),
  fc.record({ name: fc.constant('Valid name'), extra: fc.string() }),
  fc.record({ name: fc.constant(null) }),
);

const REQUIRED_KEYS = Object.keys(exampleProject);
const invalidResponse = fc.oneof(
  fc.constantFrom(...REQUIRED_KEYS).map((k) => {
    const copy: Json = Object.fromEntries(
      Object.entries(exampleProject).filter(([key]) => key !== k),
    );
    return copy;
  }),
  fc.string({ minLength: 1, maxLength: 10 }).map((k) => ({ ...exampleProject, [`x${k}`]: 1 })),
  fc.constantFrom(...REQUIRED_KEYS).map((k) => ({ ...exampleProject, [k]: 12345 })),
  fc.constant({}),
);

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 16: Only contract-valid data crosses the Api_Client
  it('Property 16: Only contract-valid data crosses the Api_Client (Validates: Requirements 5.1, 5.2, 5.8)', async () => {
    await fc.assert(
      fc.asyncProperty(
        invalidRequest,
        invalidResponse,
        fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,30}$/),
        async (badRequest, badResponse, name) => {
          // An invalid request body is never sent.
          const none = createFakeFetch(() => jsonResponse(201, exampleProject));
          const apiNone = createTestApi({ fetchFn: none.fetchFn });
          const rejected = await apiNone.client.send(projectsCreate, {
            body: badRequest as never,
            correlationId: CORRELATION_ID,
          });
          expect(none.calls).toHaveLength(0);
          expect(rejected.ok).toBe(false);
          if (!rejected.ok) {
            expect(rejected.error.source).toBe('client');
            expect(rejected.error.envelope.code).toBe('VALIDATION_ERROR');
            expect(rejected.error.envelope.correlationId).toBe(CORRELATION_ID);
          }

          // An invalid success body yields VALIDATION_ERROR and no data.
          const bad = createFakeFetch(() => jsonResponse(201, badResponse));
          const apiBad = createTestApi({ fetchFn: bad.fetchFn });
          const invalid = await apiBad.client.send(projectsCreate, {
            body: { name },
            correlationId: CORRELATION_ID,
          });
          expect(bad.calls).toHaveLength(1);
          expect(invalid.ok).toBe(false);
          expect('data' in invalid).toBe(false);
          if (!invalid.ok) {
            expect(invalid.error.envelope.code).toBe('VALIDATION_ERROR');
            expect(invalid.error.envelope.retryable).toBe(false);
            expect(invalid.error.envelope.correlationId).toBe(CORRELATION_ID);
          }

          // A valid body in both directions passes.
          const good = createFakeFetch(() => jsonResponse(201, exampleProject));
          const apiGood = createTestApi({ fetchFn: good.fetchFn });
          const ok = await apiGood.client.send(projectsCreate, { body: { name } });
          expect(ok.ok).toBe(true);
          if (ok.ok) expect(ok.data).toEqual(exampleProject);
          expect(JSON.parse(good.calls[0]?.body ?? 'null')).toEqual({ name });
        },
      ),
    );
  });
});
