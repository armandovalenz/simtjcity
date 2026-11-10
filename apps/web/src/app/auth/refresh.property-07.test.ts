// Feature: web-shell-auth, Property 7: Concurrent callers share one refresh
// Validates: Requirements 2.2
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createAuthModule } from './auth-module';
import { createSingleFlight } from './refresh';
import { createTestAuthEnv, jsonResponse, makeTokens, tokenEndpointBody } from './testing';

const NOW = 1_800_000_000;

describe('Property 7: Concurrent callers share one refresh', () => {
  it('createSingleFlight runs the task once for any number of concurrent callers', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 50 }), async (callers) => {
        let runs = 0;
        const flight = createSingleFlight(async () => {
          runs += 1;
          await Promise.resolve();
          return runs;
        });
        const results = await Promise.all(Array.from({ length: callers }, () => flight()));
        expect(runs).toBe(1);
        expect(new Set(results).size).toBe(1);
        await flight();
        expect(runs).toBe(2);
      }),
    );
  });

  it('shares one token request, gives every caller the new token, or ends the session once', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 50 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 5 }),
        async (callers, succeeds, delayTurns) => {
          const first = makeTokens({ nowSeconds: NOW, ttl: 3600, suffix: '-first' });
          const second = makeTokens({ nowSeconds: NOW, ttl: 7200, suffix: '-second' });
          let tokenRequests = 0;
          const env = createTestAuthEnv({
            nowSeconds: NOW,
            responder: async () => {
              tokenRequests += 1;
              for (let i = 0; i < delayTurns; i += 1) await Promise.resolve();
              return succeeds
                ? jsonResponse(
                    200,
                    tokenEndpointBody({ idToken: second.idToken, accessToken: second.accessToken }),
                  )
                : jsonResponse(400, { error: 'invalid_grant' });
            },
          });
          const auth = createAuthModule(env.deps);
          expect(
            auth.establishSession(first, { clientId: 'publicclient123', origin: 'managedLogin' }),
          ).toEqual({ ok: true });
          env.clock.ms = (NOW + 3300) * 1000; // exp - 300 = NOW + 3300: due

          const settled = await Promise.allSettled(
            Array.from({ length: callers }, () => auth.getAccessToken()),
          );
          expect(tokenRequests).toBe(1);
          if (succeeds) {
            for (const s of settled) {
              expect(s).toEqual({ status: 'fulfilled', value: second.accessToken });
            }
            expect(env.signInRoutes).toHaveLength(0);
          } else {
            for (const s of settled) expect(s.status).toBe('rejected');
            expect(env.signInRoutes).toHaveLength(1);
          }
        },
      ),
    );
  });
});
