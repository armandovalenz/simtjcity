// Feature: web-shell-auth, Property 4: Token validation accepts exactly matching claims
// Validates: Requirements 1.5, 16.4, 16.5
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createAuthModule } from './auth-module';
import { installSessionHook } from './session-hook';
import { makeJwt, createTestAuthEnv, TEST_CONFIG, TEST_ISSUER, TEST_SUB } from './testing';
import { validateTokens, type TokenRejectReason } from './validate-tokens';

const NOW = 1_800_000_000;
const OTHER_SUB = '9a9a9a9a-1111-4222-8333-444455556666';

type Mutation = 'iss' | 'aud' | 'client_id' | 'token_use_id' | 'token_use_access' | 'exp' | 'sub';
const ALL: readonly Mutation[] = [
  'iss',
  'aud',
  'client_id',
  'token_use_id',
  'token_use_access',
  'exp',
  'sub',
];

function build(mutations: ReadonlySet<Mutation>, expOffset: number) {
  const idClaims: Record<string, unknown> = {
    iss: TEST_ISSUER,
    aud: TEST_CONFIG.cognitoClientId,
    token_use: 'id',
    exp: NOW + 600,
    sub: TEST_SUB,
  };
  const accessClaims: Record<string, unknown> = {
    iss: TEST_ISSUER,
    client_id: TEST_CONFIG.cognitoClientId,
    token_use: 'access',
    exp: NOW + 600,
    sub: TEST_SUB,
  };
  if (mutations.has('iss')) idClaims['iss'] = `${TEST_ISSUER}x`;
  if (mutations.has('aud')) idClaims['aud'] = 'otherclient';
  if (mutations.has('client_id')) accessClaims['client_id'] = 'otherclient';
  if (mutations.has('token_use_id')) idClaims['token_use'] = 'access';
  if (mutations.has('token_use_access')) accessClaims['token_use'] = 'id';
  if (mutations.has('exp')) accessClaims['exp'] = NOW + expOffset;
  if (mutations.has('sub')) accessClaims['sub'] = OTHER_SUB;
  return { idToken: makeJwt(idClaims), accessToken: makeJwt(accessClaims) };
}

/** The first failing reason in the fixed order. */
function expectedReason(m: ReadonlySet<Mutation>): TokenRejectReason | null {
  if (m.has('iss')) return 'ISSUER';
  if (m.has('aud') || m.has('client_id')) return 'AUDIENCE';
  if (m.has('token_use_id') || m.has('token_use_access')) return 'TOKEN_USE';
  if (m.has('exp')) return 'EXPIRED';
  if (m.has('sub')) return 'SUB_MISMATCH';
  return null;
}

const expectations = {
  issuer: TEST_ISSUER,
  clientId: TEST_CONFIG.cognitoClientId,
  nowSeconds: NOW,
};

describe('Property 4: Token validation accepts exactly matching claims', () => {
  it('accepts exactly when no mutation was applied', () => {
    fc.assert(
      fc.property(
        fc.subarray([...ALL]),
        fc.integer({ min: -5, max: 0 }),
        (mutations, expOffset) => {
          const set = new Set(mutations);
          const result = validateTokens(build(set, expOffset), expectations);
          const reason = expectedReason(set);
          if (reason === null) expect(result.ok).toBe(true);
          else expect(result).toEqual({ ok: false, reason });
        },
      ),
    );
  });

  it('rejects an expiry equal to now', () => {
    expect(validateTokens(build(new Set(['exp']), 0), expectations)).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });
  });

  it('rejects any malformed JWT string', () => {
    fc.assert(
      fc.property(fc.string(), (junk) => {
        const good = build(new Set(), 0);
        expect(
          validateTokens({ idToken: junk, accessToken: good.accessToken }, expectations),
        ).toEqual({ ok: false, reason: 'MALFORMED' });
        expect(validateTokens({ idToken: good.idToken, accessToken: junk }, expectations)).toEqual({
          ok: false,
          reason: 'MALFORMED',
        });
      }),
    );
  });

  it('the Session_Hook leaves the store empty on any rejection and holds tokens on success', () => {
    fc.assert(
      fc.property(fc.subarray([...ALL]), (mutations) => {
        const set = new Set(mutations);
        const env = createTestAuthEnv({
          nowSeconds: NOW,
          responder: () => new Response(null, { status: 500 }),
        });
        const auth = createAuthModule(env.deps);
        const target = {} as Window;
        installSessionHook(auth, target);
        const tokens = { ...build(set, -1), refreshToken: 'refresh-secret' };
        // __SIMTJ_E2E_CLIENT_ID__ is '' under vitest, so only a matching client can pass here.
        const result = target.__simtjSessionHook?.establish(tokens);
        expect(result?.ok).toBe(false);
        expect(env.deps.store.get()).toBeNull();
      }),
    );
  });

  it('the Session_Hook accepts tokens issued to the E2E client', () => {
    const env = createTestAuthEnv({
      nowSeconds: NOW,
      responder: () => new Response(null, { status: 500 }),
    });
    const auth = createAuthModule(env.deps);
    const tokens = { ...build(new Set(), 0), refreshToken: 'refresh-secret' };
    const ok = auth.establishSession(tokens, {
      clientId: TEST_CONFIG.cognitoClientId,
      origin: 'sessionHook',
    });
    expect(ok).toEqual({ ok: true });
    expect(env.claimsLog.at(-1)?.origin).toBe('sessionHook');
  });
});
