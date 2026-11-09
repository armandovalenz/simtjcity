// Test helpers for the Auth_Module: unsigned JWTs, token fixtures and a fake environment.
import { base64UrlEncode } from './base64url';
import type { AuthDeps } from './auth-module';
import { createTokenStore } from './token-store';
import type { SessionClaims, SessionWriter } from '../../shared/session/session-store';
import { createFakeFetch, jsonResponse, type FakeFetch } from '../../shared/api/testing';

export const TEST_CONFIG = {
  cognitoDomain: 'https://auth.example.invalid/',
  cognitoClientId: 'publicclient123',
  cognitoRegion: 'us-east-1',
  cognitoUserPoolId: 'us-east-1_AbCdEf123',
} as const;

export const TEST_ISSUER = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_AbCdEf123';
export const TEST_SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
export const TEST_ORIGIN = 'https://app.example.invalid';

export function makeJwt(payload: Record<string, unknown>): string {
  const enc = (value: unknown): string =>
    base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
  return `${enc({ alg: 'none', typ: 'JWT' })}.${enc(payload)}.${base64UrlEncode(new Uint8Array([1, 2, 3]))}`;
}

export interface TokenFixtureOptions {
  nowSeconds: number;
  /** Seconds until expiry. */
  ttl?: number;
  groups?: unknown;
  clientId?: string;
  sub?: string;
  suffix?: string;
}

export function makeTokens(o: TokenFixtureOptions): {
  idToken: string;
  accessToken: string;
  refreshToken: string;
} {
  const exp = o.nowSeconds + (o.ttl ?? 3600);
  const sub = o.sub ?? TEST_SUB;
  const clientId = o.clientId ?? TEST_CONFIG.cognitoClientId;
  const suffix = o.suffix ?? '';
  return {
    idToken: makeJwt({
      iss: TEST_ISSUER,
      aud: clientId,
      token_use: 'id',
      exp,
      sub,
      email: 'person@example.invalid',
      'cognito:groups': o.groups === undefined ? ['simtj-player'] : o.groups,
      jti: `id${suffix}`,
    }),
    accessToken: makeJwt({
      iss: TEST_ISSUER,
      client_id: clientId,
      token_use: 'access',
      exp,
      sub,
      jti: `access${suffix}`,
    }),
    refreshToken: `refresh-token-secret${suffix}`,
  };
}

export function tokenEndpointBody(t: {
  idToken: string;
  accessToken: string;
  refreshToken?: string;
}): Record<string, string | number> {
  return {
    id_token: t.idToken,
    access_token: t.accessToken,
    ...(t.refreshToken === undefined ? {} : { refresh_token: t.refreshToken }),
    expires_in: 3600,
    token_type: 'Bearer',
  };
}

export function deterministicRandom(seed = 7): (n: number) => Uint8Array {
  let x = seed;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      out[i] = x & 0xff;
    }
    return out;
  };
}

export function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & {
  readonly writes: string[];
  readonly data: Map<string, string>;
} {
  const data = new Map<string, string>();
  const writes: string[] = [];
  return {
    data,
    writes,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      writes.push(`${k}=${v}`);
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

export interface TestAuthEnv {
  deps: AuthDeps;
  fake: FakeFetch;
  storage: ReturnType<typeof memoryStorage>;
  navigations: string[];
  replacements: string[];
  announcements: string[];
  claimsLog: Array<SessionClaims | null>;
  signInRoutes: number[];
  calls: { clearCache: number; resetBus: number; sessionCleared: number; visibleCleared: number };
  clock: { ms: number; nowMs(): number };
  currentPath: { value: string };
}

export function createTestAuthEnv(o: {
  responder: Parameters<typeof createFakeFetch>[0];
  nowSeconds?: number;
  revokeSignal?: () => AbortSignal;
}): TestAuthEnv {
  const fake = createFakeFetch(o.responder);
  const storage = memoryStorage();
  const navigations: string[] = [];
  const replacements: string[] = [];
  const announcements: string[] = [];
  const claimsLog: Array<SessionClaims | null> = [];
  const signInRoutes: number[] = [];
  const calls = { clearCache: 0, resetBus: 0, sessionCleared: 0, visibleCleared: 0 };
  const clock = {
    ms: (o.nowSeconds ?? 1_800_000_000) * 1000,
    nowMs(): number {
      return this.ms;
    },
  };
  const currentPath = { value: '/projects/prj-a/editor' };
  const session: SessionWriter = {
    setClaims: (c) => {
      claimsLog.push(c);
    },
    setActiveProject: () => undefined,
    addVisibleProjects: () => undefined,
    clearVisibleProjects: () => {
      calls.visibleCleared += 1;
    },
  };
  const deps: AuthDeps = {
    config: TEST_CONFIG,
    store: createTokenStore(),
    session,
    fetchFn: fake.fetchFn,
    clock,
    random: deterministicRandom(),
    sessionStorage: storage,
    navigate: (url) => navigations.push(url),
    replaceUrl: (path) => replacements.push(path),
    onSessionCleared: () => {
      calls.sessionCleared += 1;
    },
    origin: TEST_ORIGIN,
    locale: () => 'en-US',
    t: ((key: string, params?: Record<string, string>) =>
      `${key}${params ? JSON.stringify(params) : ''}`) as unknown as AuthDeps['t'],
    announce: (m) => announcements.push(m),
    currentPath: () => currentPath.value,
    goToSignIn: () => {
      signInRoutes.push(1);
    },
    clearCache: () => {
      calls.clearCache += 1;
    },
    resetBus: () => {
      calls.resetBus += 1;
    },
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    newCorrelationId: () => '11111111-1111-4111-8111-111111111111',
    ...(o.revokeSignal ? { revokeSignal: o.revokeSignal } : {}),
  };
  return {
    deps,
    fake,
    storage,
    navigations,
    replacements,
    announcements,
    claimsLog,
    signInRoutes,
    calls,
    clock,
    currentPath,
  };
}

export { jsonResponse };
