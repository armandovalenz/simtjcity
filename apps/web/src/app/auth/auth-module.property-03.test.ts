// Feature: web-shell-auth, Property 3: Tokens never leave memory, and the pending item never outlives the callback
// Validates: Requirements 1.9, 1.10, 16.6
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createAuthModule, PENDING_KEY } from './auth-module';
import { createTestAuthEnv, jsonResponse, makeTokens, tokenEndpointBody } from './testing';

const NOW = 1_800_000_000;

type Op =
  'signIn' | 'callbackOk' | 'callbackError' | 'callbackMismatch' | 'refresh' | 'hook' | 'signOut';
const OPS: readonly Op[] = [
  'signIn',
  'callbackOk',
  'callbackError',
  'callbackMismatch',
  'refresh',
  'hook',
  'signOut',
];

describe('Property 3: Tokens never leave memory, the pending item never outlives the callback', () => {
  it('records no token in any write or URL, and deletes the pending item on every callback', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...OPS), { minLength: 1, maxLength: 12 }),
        fc.stringMatching(/^[a-z0-9]{12}$/),
        async (ops, salt) => {
          let generation = 0;
          const issued: string[] = [];
          const issue = (ttl = 3600) => {
            generation += 1;
            const tokens = makeTokens({
              nowSeconds: NOW,
              ttl,
              suffix: `-${salt}-${String(generation)}`,
            });
            issued.push(tokens.idToken, tokens.accessToken, tokens.refreshToken);
            return tokens;
          };
          const env = createTestAuthEnv({
            nowSeconds: NOW,
            responder: () => {
              const t = issue();
              return jsonResponse(200, tokenEndpointBody(t));
            },
          });
          const auth = createAuthModule(env.deps);

          for (const op of ops) {
            if (op === 'signIn') await auth.signIn('/projects/prj-a/editor');
            else if (op === 'callbackOk' || op === 'callbackMismatch') {
              const raw = env.storage.getItem(PENDING_KEY);
              const state = raw === null ? 'none' : (JSON.parse(raw) as { state: string }).state;
              await auth.completeCallback(
                new URLSearchParams({ code: 'code', state: op === 'callbackOk' ? state : 'wrong' }),
              );
              expect(env.storage.getItem(PENDING_KEY)).toBeNull();
            } else if (op === 'callbackError') {
              await auth.completeCallback(new URLSearchParams({ error: 'server_error' }));
              expect(env.storage.getItem(PENDING_KEY)).toBeNull();
            } else if (op === 'refresh') {
              env.clock.ms += 3400 * 1000;
              await auth.getAccessToken().catch(() => undefined);
            } else if (op === 'hook') {
              const t = issue();
              auth.establishSession(t, { clientId: 'publicclient123', origin: 'sessionHook' });
            } else {
              await auth.signOut();
            }
          }

          const observable = [
            ...env.storage.writes,
            ...env.navigations,
            ...env.replacements,
            ...env.fake.calls.map((c) => c.url),
          ].join('\n');
          for (const token of issued) expect(observable).not.toContain(token);
        },
      ),
    );
  });
});
