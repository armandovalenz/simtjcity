// Unit tests for the Auth_Module with recorded Cognito responses (task 10.14).
// Requirements: 1.11, 2.1, 2.3, 2.4, 2.5, 2.6, 17.17, 17.22
import { describe, expect, it } from 'vitest';
import { createAuthModule, PENDING_KEY, RETURN_TO_KEY } from './auth-module';
import {
  createTestAuthEnv,
  jsonResponse,
  makeTokens,
  tokenEndpointBody,
  TEST_ORIGIN,
} from './testing';

const NOW = 1_800_000_000;
const CLIENT = 'publicclient123';

function formOf(body: string | undefined): URLSearchParams {
  return new URLSearchParams(body ?? '');
}

async function signedIn(groups: unknown = ['simtj-player']) {
  const first = makeTokens({ nowSeconds: NOW, groups, suffix: '-1' });
  const refreshed = makeTokens({ nowSeconds: NOW + 3300, groups, suffix: '-2' });
  const refreshedAdmin = makeTokens({
    nowSeconds: NOW + 3300,
    groups: ['simtj-admin'],
    suffix: '-3',
  });
  let refreshBody: unknown = tokenEndpointBody({
    idToken: refreshed.idToken,
    accessToken: refreshed.accessToken,
  });
  let refreshStatus = 200;
  let revoke: () => Promise<Response> = () => Promise.resolve(jsonResponse(200, {}));
  const env = createTestAuthEnv({
    nowSeconds: NOW,
    responder: (call) => {
      if (call.url.endsWith('/oauth2/revoke')) return revoke();
      const grant = formOf(call.body).get('grant_type');
      if (grant === 'authorization_code') return jsonResponse(200, tokenEndpointBody(first));
      return jsonResponse(refreshStatus, refreshBody);
    },
  });
  const auth = createAuthModule(env.deps);
  await auth.signIn('/projects/prj-a/editor');
  const pending = JSON.parse(env.storage.getItem(PENDING_KEY) ?? '{}') as { state: string };
  const outcome = await auth.completeCallback(
    new URLSearchParams({ code: 'abc', state: pending.state, extra: '1' }),
  );
  return {
    env,
    auth,
    first,
    refreshed,
    outcome,
    setRefresh: (status: number, body: unknown) => {
      refreshStatus = status;
      refreshBody = body;
    },
    refreshedAdmin,
    setRevoke: (fn: () => Promise<Response>) => {
      revoke = fn;
    },
  };
}

describe('Auth_Module', () => {
  it('signs in: pending item, authorize URL with lang, callback exchange, replaceUrl', async () => {
    const { env, outcome } = await signedIn();
    expect(outcome).toEqual({ kind: 'signedIn', returnTo: '/projects/prj-a/editor' });
    const authorize = new URL(env.navigations[0] ?? '');
    expect(authorize.searchParams.get('lang')).toBe('en');
    expect(env.storage.getItem(PENDING_KEY)).toBeNull();
    expect(env.replacements).toEqual(['/projects/prj-a/editor']);
    expect(env.replacements.join()).not.toMatch(/code|state/);
    const exchange = formOf(env.fake.calls[0]?.body);
    expect(exchange.get('grant_type')).toBe('authorization_code');
    expect(exchange.get('redirect_uri')).toBe(`${TEST_ORIGIN}/auth/callback`);
    expect(exchange.get('client_id')).toBe(CLIENT);
    expect(env.claimsLog.at(-1)?.role).toBe('simtj-player');
    expect(env.claimsLog.at(-1)?.signInMethod).toBe('emailCode');
  });

  it('uses lang=es for es-MX', async () => {
    const env = createTestAuthEnv({ responder: () => jsonResponse(200, {}) });
    const auth = createAuthModule({ ...env.deps, locale: () => 'es-MX' });
    await auth.signIn('/projects');
    expect(new URL(env.navigations[0] ?? '').searchParams.get('lang')).toBe('es');
  });

  it('sanitizes the return target stored in the pending item', async () => {
    const env = createTestAuthEnv({ responder: () => jsonResponse(200, {}) });
    const auth = createAuthModule(env.deps);
    await auth.signIn('https://evil.example/x');
    const pending = JSON.parse(env.storage.getItem(PENDING_KEY) ?? '{}') as { returnTo: string };
    expect(pending.returnTo).toBe('/projects');
  });

  it('calls replaceUrl without code and state after a failed callback (1.11)', async () => {
    const env = createTestAuthEnv({ responder: () => jsonResponse(200, {}) });
    const auth = createAuthModule(env.deps);
    const outcome = await auth.completeCallback(new URLSearchParams({ code: 'x', state: 'y' }));
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'NO_PENDING' });
    expect(env.replacements).toEqual(['/sign-in']);
    const denied = await auth.completeCallback(new URLSearchParams({ error: 'access_denied' }));
    expect(denied.kind).toBe('accessDenied');
    expect(env.fake.calls).toHaveLength(0);
  });

  it('sends one refresh at exp - 300 with no reload (2.1)', async () => {
    const s = await signedIn();
    s.env.clock.ms = (NOW + 3299) * 1000;
    expect(await s.auth.getAccessToken()).toBe(s.first.accessToken);
    expect(s.env.fake.calls).toHaveLength(1); // only the code exchange
    s.env.clock.ms = (NOW + 3300) * 1000;
    expect(await s.auth.getAccessToken()).toBe(s.refreshed.accessToken);
    const refreshCalls = s.env.fake.calls.filter(
      (c) => formOf(c.body).get('grant_type') === 'refresh_token',
    );
    expect(refreshCalls).toHaveLength(1);
    expect(formOf(refreshCalls[0]?.body).get('refresh_token')).toBe(s.first.refreshToken);
    expect(s.env.navigations).toHaveLength(1); // only the authorize redirect
  });

  it('keeps the old refresh token when the response has none', async () => {
    const s = await signedIn();
    s.env.clock.ms = (NOW + 3300) * 1000;
    await s.auth.getAccessToken();
    expect(s.env.deps.store.get()?.refreshToken).toBe(s.first.refreshToken);
  });

  it('ends the session on invalid_grant and routes to /sign-in with the return target (2.3)', async () => {
    const s = await signedIn();
    s.setRefresh(400, { error: 'invalid_grant' });
    s.env.currentPath.value = '/projects/prj-a/editor?x=1';
    s.env.clock.ms = (NOW + 3300) * 1000;
    await expect(s.auth.getAccessToken()).rejects.toBeDefined();
    expect(s.env.deps.store.get()).toBeNull();
    expect(s.env.claimsLog.at(-1)).toBeNull();
    expect(s.env.announcements).toEqual(['auth.sessionEnded']);
    expect(s.env.signInRoutes).toHaveLength(1);
    expect(s.env.storage.getItem(RETURN_TO_KEY)).toBe('/projects/prj-a/editor?x=1');
  });

  it('ends the session when a refresh returns a different sub', async () => {
    const s = await signedIn();
    const other = makeTokens({ nowSeconds: NOW + 3300, sub: 'other-user-sub', suffix: '-o' });
    s.setRefresh(
      200,
      tokenEndpointBody({ idToken: other.idToken, accessToken: other.accessToken }),
    );
    s.env.clock.ms = (NOW + 3300) * 1000;
    await expect(s.auth.getAccessToken()).rejects.toBeDefined();
    expect(s.env.deps.store.get()).toBeNull();
    expect(s.env.claimsLog.at(-1)).toBeNull();
    expect(s.env.signInRoutes).toHaveLength(1);
  });

  it('publishes a changed role and runs the role-change steps (17.17)', async () => {
    const s = await signedIn();
    s.setRefresh(
      200,
      tokenEndpointBody({
        idToken: s.refreshedAdmin.idToken,
        accessToken: s.refreshedAdmin.accessToken,
      }),
    );
    s.env.clock.ms = (NOW + 3300) * 1000;
    await s.auth.getAccessToken();
    expect(s.env.claimsLog.at(-1)?.role).toBe('simtj-admin');
    expect(s.env.calls.clearCache).toBe(1);
    expect(s.env.calls.visibleCleared).toBe(1);
    expect(s.env.calls.resetBus).toBe(0);
    expect(s.env.announcements).toEqual(['auth.roleChanged{"role":"roles.simtj-admin"}']);
  });

  it('resets the bus when the role becomes null (17.21)', async () => {
    const s = await signedIn();
    const none = makeTokens({ nowSeconds: NOW + 3300, groups: [], suffix: '-n' });
    s.setRefresh(200, tokenEndpointBody({ idToken: none.idToken, accessToken: none.accessToken }));
    s.env.clock.ms = (NOW + 3300) * 1000;
    await s.auth.getAccessToken();
    expect(s.env.claimsLog.at(-1)?.role).toBeNull();
    expect(s.env.calls.resetBus).toBe(1);
    expect(s.env.announcements).toEqual([]);
  });

  it('signs out: clears state, still navigates when the revoke rejects (2.5, 2.6)', async () => {
    const s = await signedIn();
    s.setRevoke(() => Promise.reject(new Error('network')));
    await s.auth.signOut();
    expect(s.env.deps.store.get()).toBeNull();
    expect(s.env.claimsLog.at(-1)).toBeNull();
    expect(s.env.calls.clearCache).toBeGreaterThan(0);
    expect(s.env.calls.sessionCleared).toBe(1);
    const logout = new URL(s.env.navigations.at(-1) ?? '');
    expect(logout.pathname).toBe('/logout');
    expect(logout.searchParams.get('logout_uri')).toBe(`${TEST_ORIGIN}/signed-out`);
  });

  it('still navigates when the revoke never answers within the timeout (2.6)', async () => {
    const controller = new AbortController();
    const first = makeTokens({ nowSeconds: NOW });
    const env = createTestAuthEnv({
      nowSeconds: NOW,
      revokeSignal: () => controller.signal,
      responder: (call) =>
        call.url.endsWith('/oauth2/revoke')
          ? new Promise<Response>(() => undefined)
          : jsonResponse(200, tokenEndpointBody(first)),
    });
    const auth = createAuthModule(env.deps);
    auth.establishSession(first, { clientId: CLIENT, origin: 'managedLogin' });
    const done = auth.signOut();
    controller.abort();
    await done;
    expect(env.navigations.at(-1)).toContain('/logout');
    expect(env.deps.store.get()).toBeNull();
  });

  it('starts with an empty store after a reload (2.4)', async () => {
    const s = await signedIn();
    const reloaded = createTestAuthEnv({ responder: () => jsonResponse(200, {}) });
    const auth = createAuthModule(reloaded.deps);
    expect(reloaded.deps.store.get()).toBeNull();
    await expect(auth.getAccessToken()).rejects.toBeDefined();
    expect(s.env.deps.store.get()).not.toBeNull();
  });
});
