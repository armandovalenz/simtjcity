// Demo password sign-in (dev-only exception to D-03): which Cognito calls are made, how the session
// is adopted, and that credentials appear nowhere except the Cognito request body.
import { describe, expect, it, vi } from 'vitest';
import { createAuthModule, type AuthDeps } from './auth-module';
import { createTokenStore } from './token-store';
const REGION = 'us-east-1';
const POOL = 'us-east-1_AbCdEf123';
const CLIENT = 'publicclient123';
const SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
const NOW = 1_800_000_000;
const PASSWORD = 'S3cret-demo-pw!';
const USER = 'demo.runner.01@demo.simtj.invalid';
const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (o: unknown): string => `${b64({ alg: 'none' })}.${b64(o)}.sig`;
const iss = `https://cognito-idp.${REGION}.amazonaws.com/${POOL}`;
const tokens = {
  IdToken: jwt({
    iss,
    aud: CLIENT,
    token_use: 'id',
    exp: NOW + 3600,
    sub: SUB,
    'cognito:groups': ['simtj-admin'],
  }),
  AccessToken: jwt({ iss, client_id: CLIENT, token_use: 'access', exp: NOW + 3600, sub: SUB }),
  RefreshToken: 'refresh-opaque',
};
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });
function setup(fetchFn: typeof fetch) {
  const store = createTokenStore();
  const setClaims = vi.fn();
  const warn = vi.fn();
  const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
  const logger = { log: vi.fn(), debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() };
  const deps = {
    config: {
      cognitoDomain: 'https://auth.example.invalid',
      cognitoClientId: CLIENT,
      cognitoRegion: REGION,
      cognitoUserPoolId: POOL,
    },
    store,
    session: { setClaims, clearVisibleProjects: vi.fn() },
    fetchFn,
    clock: { nowMs: () => NOW * 1000 },
    random: (n: number) => new Uint8Array(n),
    sessionStorage: storage,
    navigate: vi.fn(),
    replaceUrl: vi.fn(),
    onSessionCleared: vi.fn(),
    origin: 'https://app.example.invalid',
    locale: () => 'en-US',
    t: (k: string) => k,
    announce: vi.fn(),
    currentPath: () => '/sign-in',
    goToSignIn: vi.fn(),
    clearCache: vi.fn(),
    resetBus: vi.fn(),
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    logger,
  } as unknown as AuthDeps;
  return { auth: createAuthModule(deps), store, setClaims, logger, storage, deps };
}
describe('signInWithPassword', () => {
  it('calls InitiateAuth USER_AUTH with PREFERRED_CHALLENGE PASSWORD and adopts the session like OTP', async () => {
    const fetchFn = vi.fn(() => Promise.resolve(json({ AuthenticationResult: tokens })));
    const { auth, store, setClaims, storage } = setup(fetchFn);
    const out = await auth.signInWithPassword(USER, PASSWORD, '/projects/prj-a');
    expect(out).toEqual({ kind: 'signedIn', returnTo: '/projects/prj-a' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe(`https://cognito-idp.${REGION}.amazonaws.com/`);
    expect((init.headers as Record<string, string>)['X-Amz-Target']).toBe(
      'AWSCognitoIdentityProviderService.InitiateAuth',
    );
    expect(JSON.parse(init.body as string)).toEqual({
      AuthFlow: 'USER_AUTH',
      ClientId: CLIENT,
      AuthParameters: { USERNAME: USER, PREFERRED_CHALLENGE: 'PASSWORD', PASSWORD },
    });
    expect(init.credentials).toBe('omit');
    // Same Token_Store and session claims as the OTP flow.
    expect(store.get()).toEqual({
      idToken: tokens.IdToken,
      accessToken: tokens.AccessToken,
      refreshToken: 'refresh-opaque',
    });
    expect(setClaims).toHaveBeenCalledWith(
      expect.objectContaining({
        userSub: SUB,
        role: 'simtj-admin',
        origin: 'managedLogin',
        signInMethod: 'password',
      }),
    );
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it('answers a PASSWORD challenge with RespondToAuthChallenge', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json({ ChallengeName: 'PASSWORD', Session: 'sess-1' }))
      .mockResolvedValueOnce(json({ AuthenticationResult: tokens }));
    const { auth } = setup(fetchFn);
    expect((await auth.signInWithPassword(USER, PASSWORD, '/projects')).kind).toBe('signedIn');
    const [, init] = fetchFn.mock.calls[1] as [URL, RequestInit];
    expect((init.headers as Record<string, string>)['X-Amz-Target']).toBe(
      'AWSCognitoIdentityProviderService.RespondToAuthChallenge',
    );
    expect(JSON.parse(init.body as string)).toEqual({
      ChallengeName: 'PASSWORD',
      ClientId: CLIENT,
      Session: 'sess-1',
      ChallengeResponses: { USERNAME: USER, PASSWORD },
    });
  });
  it.each([
    ['not authorized', json({ __type: 'NotAuthorizedException' }, 400)],
    ['user not found', json({ __type: 'UserNotFoundException' }, 400)],
    ['throttled', json({ __type: 'TooManyRequestsException' }, 400)],
    ['another challenge', json({ ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 's' })],
    ['malformed body', json({ AuthenticationResult: { IdToken: 1 } })],
  ])('fails identically for %s: no session, no credentials logged', async (_name, response) => {
    const fetchFn = vi.fn(() => Promise.resolve(response.clone()));
    const { auth, store, setClaims, logger, storage, deps } = setup(fetchFn);
    expect(await auth.signInWithPassword(USER, PASSWORD, '/projects')).toEqual({ kind: 'failed' });
    expect(store.get()).toBeNull();
    expect(setClaims).not.toHaveBeenCalled();
    const everything = JSON.stringify([
      logger.log.mock.calls,
      logger.warn.mock.calls,
      logger.error.mock.calls,
      storage.setItem.mock.calls,
      (deps.navigate as ReturnType<typeof vi.fn>).mock.calls,
    ]);
    expect(everything).not.toContain(PASSWORD);
    expect(everything).not.toContain(USER);
  });
  it('treats a network error as the same generic failure', async () => {
    const fetchFn = vi.fn(() => Promise.reject(new TypeError('offline')));
    const { auth } = setup(fetchFn);
    expect(await auth.signInWithPassword(USER, PASSWORD, '/projects')).toEqual({ kind: 'failed' });
  });
  it('rejects tokens issued for another client without adopting them', async () => {
    const bad = {
      ...tokens,
      AccessToken: jwt({ iss, client_id: 'other', token_use: 'access', exp: NOW + 9, sub: SUB }),
    };
    const fetchFn = vi.fn(() => Promise.resolve(json({ AuthenticationResult: bad })));
    const { auth, store } = setup(fetchFn);
    expect(await auth.signInWithPassword(USER, PASSWORD, '/projects')).toEqual({ kind: 'failed' });
    expect(store.get()).toBeNull();
  });
  it('makes no request for empty credentials', async () => {
    const fetchFn = vi.fn();
    const { auth } = setup(fetchFn);
    expect(await auth.signInWithPassword('', '', '/projects')).toEqual({ kind: 'failed' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it('refreshes and signs out through the same endpoints as the OTP flow', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json({ AuthenticationResult: tokens }))
      .mockResolvedValue(new Response('{}', { status: 200 }));
    const { auth, deps } = setup(fetchFn);
    await auth.signInWithPassword(USER, PASSWORD, '/projects');
    await auth.signOut();
    const revoke = fetchFn.mock.calls[1] as [URL, RequestInit];
    expect(String(revoke[0])).toBe('https://auth.example.invalid/oauth2/revoke');
    expect(revoke[1].body as string).toContain('token=refresh-opaque');
    expect(deps.navigate).toHaveBeenCalledWith(expect.stringContaining('/logout'));
  });
  it('keeps signInMethod password across a token refresh', async () => {
    const nowMs = { v: NOW * 1000 };
    const refreshed = {
      access_token: jwt({ iss, client_id: CLIENT, token_use: 'access', exp: NOW + 7200, sub: SUB }),
      id_token: jwt({
        iss,
        aud: CLIENT,
        token_use: 'id',
        exp: NOW + 7200,
        sub: SUB,
        'cognito:groups': ['simtj-admin'],
      }),
    };
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json({ AuthenticationResult: tokens }))
      .mockResolvedValue(json(refreshed));
    const { auth, setClaims, deps } = setup(fetchFn);
    deps.clock.nowMs = () => nowMs.v;
    await auth.signInWithPassword(USER, PASSWORD, '/projects');
    nowMs.v = (NOW + 3300) * 1000;
    await auth.getAccessToken();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(setClaims).toHaveBeenLastCalledWith(
      expect.objectContaining({ signInMethod: 'password' }),
    );
  });
});
