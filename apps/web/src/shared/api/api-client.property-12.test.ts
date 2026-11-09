import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { EndpointDef } from './define-endpoint';
import { createFakeFetch, createTestApi, jsonResponse } from './testing';
import { SHELL_ENDPOINTS } from './shell-endpoints';

const endpoints: Array<EndpointDef<unknown, unknown>> = Object.values(SHELL_ENDPOINTS);

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 12: No API request leaves the browser without a Current_Role
  it('Property 12: No API request leaves the browser without a Current_Role (Validates: Requirements 17.16)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...endpoints),
        fc.record({ projectId: fc.constant('prj-a'), userSub: fc.uuid() }),
        fc.option(fc.uuid({ version: 4 }), { nil: undefined }),
        async (endpoint, params, correlationId) => {
          const { fetchFn, calls } = createFakeFetch(() => jsonResponse(200, {}));
          const { client, endSessionCalls } = createTestApi({ fetchFn, role: null });
          const result = await client.send(endpoint, {
            params,
            ...(correlationId === undefined ? {} : { correlationId }),
          });
          expect(calls).toHaveLength(0);
          expect(result.ok).toBe(false);
          if (!result.ok) {
            expect(result.error.envelope.code).toBe('FORBIDDEN');
            expect(result.error.source).toBe('client');
            expect(result.error.status).toBeNull();
          }
          expect(endSessionCalls).toEqual([]);
        },
      ),
    );
  });
});
