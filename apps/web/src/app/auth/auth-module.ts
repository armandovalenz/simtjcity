// Auth_Module (Requirements 1, 2, 16, 17.1 to 17.3, 17.17 to 17.22): Managed_Login redirect, code
// exchange, in-memory tokens, single-flight refresh, role changes and sign-out.
import type { Role } from '@simtj/contracts';
import type { RuntimeConfig } from '../../shared/config/runtime-config';
import type { Locale } from '../../shared/i18n/locale';
import type { MessageKey, MessageParams, Translated } from '../../shared/i18n/i18n';
import { newCorrelationId as defaultCorrelationId } from '../../shared/ids';
import type { ClientLogger } from '../../shared/logging/types';
import { UnauthenticatedError } from '../../shared/session/unauthenticated-error';
import type { SessionClaims, SessionWriter } from '../../shared/session/session-store';
import { sanitizeReturnTarget } from '../guard/return-target';
import { buildAuthorizeUrl, buildLogoutUrl } from './authorize-url';
import { classifyCallback, type PendingSignIn } from './callback';
import { createPkcePair, createState } from './pkce';
import {
  createRefreshScheduler,
  createSingleFlight,
  isRefreshDue,
  type Clock,
  type TimerApi,
  type VisibilitySource,
} from './refresh';
import type { TokenSet, TokenStore } from './token-store';
import {
  buildIssuer,
  validateTokens,
  type TokenCheck,
  type TokenOrigin,
  type TokenRejectReason,
} from './validate-tokens';

export const PENDING_KEY = 'simtj.auth.pending';
export const RETURN_TO_KEY = 'simtj.auth.returnTo';
export const REVOKE_TIMEOUT_MS = 3000;

export type CallbackOutcome =
  | { kind: 'signedIn'; returnTo: string }
  | {
      kind: 'failed';
      reason: 'CANCELLED_OR_FAILED' | 'STATE_MISMATCH' | 'NO_PENDING';
      correlationId: string;
    }
  | { kind: 'accessDenied'; correlationId: string };

export interface AuthModule {
  signIn(returnTo: string): Promise<void>;
  completeCallback(search: URLSearchParams): Promise<CallbackOutcome>;
  getAccessToken(): Promise<string>;
  endSession(reason: 'expired' | 'refreshFailed'): void;
  signOut(): Promise<void>;
  /** Validates and adopts a token set. Used by the Session_Hook with the E2E_Client_ID (16.4). */
  establishSession(
    tokens: TokenSet,
    options: { clientId: string; origin: TokenOrigin },
  ): { ok: true } | { ok: false; reason: TokenRejectReason };
}

export interface AuthDeps {
  config: Pick<
    RuntimeConfig,
    'cognitoDomain' | 'cognitoClientId' | 'cognitoRegion' | 'cognitoUserPoolId'
  >;
  store: TokenStore;
  session: SessionWriter;
  fetchFn: typeof fetch;
  clock: Clock;
  random: (n: number) => Uint8Array;
  sessionStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** Full-page navigation (Managed_Login, logout). */
  navigate: (url: string) => void;
  /** `history.replaceState` to a path; removes `code` and `state` from the address bar (1.11). */
  replaceUrl: (path: string) => void;
  /** Clears whatever the app keeps outside the Auth_Module (bus, cache, Visible_Project set). */
  onSessionCleared: () => void;
  origin: string;
  locale: () => Locale;
  t: (key: MessageKey, params?: MessageParams) => Translated;
  announce: (message: Translated) => void;
  /** The current path with query and hash, for the return target of `endSession`. */
  currentPath: () => string;
  /** Client-side route change to `/sign-in`. */
  goToSignIn: () => void;
  /** Clears the Api_Client response cache (17.20). */
  clearCache: () => void;
  /** Resets the App_Event_Bus (17.21). */
  resetBus: () => void;
  timers?: TimerApi;
  visibility?: VisibilitySource;
  newCorrelationId?: () => string;
  revokeSignal?: () => AbortSignal;
  logger?: ClientLogger;
}

function isPending(value: unknown): value is PendingSignIn {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['verifier'] === 'string' &&
    typeof v['state'] === 'string' &&
    typeof v['correlationId'] === 'string' &&
    typeof v['returnTo'] === 'string'
  );
}

function readTokenResponse(body: unknown, previousRefresh: string | null): TokenSet | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const refreshToken =
    typeof b['refresh_token'] === 'string' ? b['refresh_token'] : previousRefresh;
  if (
    typeof b['id_token'] !== 'string' ||
    typeof b['access_token'] !== 'string' ||
    refreshToken === null
  ) {
    return null;
  }
  return { idToken: b['id_token'], accessToken: b['access_token'], refreshToken };
}

export function createAuthModule(deps: AuthDeps): AuthModule {
  const newId = deps.newCorrelationId ?? ((): string => defaultCorrelationId());
  const issuer = buildIssuer(deps.config);
  const timers: TimerApi = deps.timers ?? {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (handle) => {
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
  };

  /** The client ID the current session was established with (Public or E2E client). */
  let sessionClientId = deps.config.cognitoClientId;
  let currentClaims: SessionClaims | null = null;
  let previousRole: Role | null = null;

  const nowSeconds = (): number => deps.clock.nowMs() / 1000;
  const fail = (event: string, category: string, correlationId?: string): void => {
    deps.logger?.warn(event, {
      failureCategory: category,
      ...(correlationId === undefined ? {} : { correlationId }),
    });
  };

  async function postToken(params: Record<string, string>): Promise<unknown> {
    const response = await deps.fetchFn(new URL('/oauth2/token', deps.config.cognitoDomain), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    if (!response.ok) throw new Error('TOKEN_ENDPOINT_REJECTED');
    return (await response.json()) as unknown;
  }

  function roleChanged(next: Role | null): void {
    // 1. publish, 2. clear cache and Visible_Project set, 3. announce, 4. reset the bus for null.
    deps.session.setClaims(currentClaims);
    deps.clearCache();
    deps.session.clearVisibleProjects();
    if (next !== null) {
      deps.announce(deps.t('auth.roleChanged', { role: deps.t(`roles.${next}` as MessageKey) }));
    } else {
      deps.resetBus();
    }
  }

  function adopt(tokens: TokenSet, claims: SessionClaims): void {
    deps.store.set(tokens);
    currentClaims = claims;
    scheduler.schedule(claims.accessExp);
  }

  function clearAll(): void {
    scheduler.cancel();
    deps.store.clear();
    currentClaims = null;
    previousRole = null;
    deps.session.setClaims(null);
    deps.session.clearVisibleProjects();
    deps.clearCache();
    deps.onSessionCleared();
  }

  const refreshOnce = createSingleFlight(async (): Promise<void> => {
    const held = deps.store.get();
    if (held === null) throw new UnauthenticatedError();
    try {
      const body = await postToken({
        grant_type: 'refresh_token',
        client_id: sessionClientId,
        refresh_token: held.refreshToken,
      });
      const tokens = readTokenResponse(body, held.refreshToken);
      if (tokens === null) throw new Error('TOKEN_RESPONSE_INVALID');
      const check = validateTokens(tokens, {
        issuer,
        clientId: sessionClientId,
        nowSeconds: nowSeconds(),
        origin: currentClaims?.origin === 'sessionHook' ? 'sessionHook' : 'managedLogin',
      });
      if (!check.ok) throw new Error('TOKEN_REJECTED');
      // Pin the identity: a refresh must never switch the session to another user.
      if (currentClaims !== null && check.claims.userSub !== currentClaims.userSub) {
        throw new Error('TOKEN_SUB_CHANGED');
      }
      const prev = previousRole;
      adopt(tokens, check.claims);
      previousRole = check.claims.role;
      if (prev !== check.claims.role) roleChanged(check.claims.role);
      else deps.session.setClaims(check.claims);
    } catch (error) {
      fail('AUTH_REFRESH_FAILED', 'REFRESH_FAILED');
      endSession('refreshFailed');
      throw error;
    }
  });

  const scheduler = createRefreshScheduler({
    clock: deps.clock,
    timers,
    ...(deps.visibility ? { visibility: deps.visibility } : {}),
    onDue: () => {
      refreshOnce().catch(() => undefined);
    },
  });

  function endSession(reason: 'expired' | 'refreshFailed'): void {
    fail('AUTH_SESSION_ENDED', reason);
    const target = sanitizeReturnTarget(deps.currentPath(), deps.origin);
    const hadSession = deps.store.get() !== null || currentClaims !== null;
    clearAll();
    deps.sessionStorage.setItem(RETURN_TO_KEY, target);
    if (hadSession) deps.announce(deps.t('auth.sessionEnded'));
    deps.goToSignIn();
  }

  function establish(
    tokens: TokenSet,
    options: { clientId: string; origin: TokenOrigin },
  ): TokenCheck {
    const check = validateTokens(tokens, {
      issuer,
      clientId: options.clientId,
      nowSeconds: nowSeconds(),
      origin: options.origin,
    });
    if (!check.ok) return check;
    sessionClientId = options.clientId;
    adopt(tokens, check.claims);
    previousRole = check.claims.role;
    deps.session.setClaims(check.claims);
    return check;
  }

  async function revoke(refreshToken: string, clientId: string): Promise<void> {
    const signal = deps.revokeSignal?.() ?? AbortSignal.timeout(REVOKE_TIMEOUT_MS);
    try {
      if (signal.aborted) return;
      const aborted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            reject(new Error('REVOKE_TIMEOUT'));
          },
          { once: true },
        );
      });
      await Promise.race([
        deps.fetchFn(new URL('/oauth2/revoke', deps.config.cognitoDomain), {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: refreshToken, client_id: clientId }).toString(),
          signal,
        }),
        aborted,
      ]);
    } catch {
      // A failed or timed-out revoke is ignored (2.6).
    }
  }

  return {
    async signIn(returnTo) {
      const pkce = await createPkcePair(deps.random);
      const state = createState(deps.random);
      const pending: PendingSignIn = {
        verifier: pkce.verifier,
        state,
        correlationId: newId(),
        returnTo: sanitizeReturnTarget(returnTo, deps.origin),
      };
      deps.sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
      deps.navigate(
        buildAuthorizeUrl({
          cognitoDomain: deps.config.cognitoDomain,
          clientId: deps.config.cognitoClientId,
          redirectUri: `${deps.origin}/auth/callback`,
          challenge: pkce.challenge,
          state,
          locale: deps.locale(),
        }),
      );
    },

    async completeCallback(search) {
      // The pending item is removed before anything else, so it never outlives the callback (1.10).
      const raw = deps.sessionStorage.getItem(PENDING_KEY);
      deps.sessionStorage.removeItem(PENDING_KEY);
      let pending: PendingSignIn | null = null;
      if (raw !== null) {
        try {
          const parsed: unknown = JSON.parse(raw);
          pending = isPending(parsed) ? parsed : null;
        } catch {
          pending = null;
        }
      }
      const decision = classifyCallback(search, pending, newId);
      const finishFailure = (outcome: CallbackOutcome): CallbackOutcome => {
        deps.session.setClaims(null);
        deps.replaceUrl('/sign-in');
        return outcome;
      };
      if (decision.kind === 'accessDenied') {
        fail('AUTH_ACCESS_DENIED', 'ACCESS_DENIED', decision.correlationId);
        return finishFailure(decision);
      }
      if (decision.kind === 'failed') {
        fail('AUTH_CALLBACK_FAILED', decision.reason, decision.correlationId);
        return finishFailure(decision);
      }
      const { pending: p } = decision;
      const failed = (): CallbackOutcome =>
        finishFailure({
          kind: 'failed',
          reason: 'CANCELLED_OR_FAILED',
          correlationId: p.correlationId,
        });
      let tokens: TokenSet | null;
      try {
        const body = await postToken({
          grant_type: 'authorization_code',
          client_id: deps.config.cognitoClientId,
          code: decision.code,
          redirect_uri: `${deps.origin}/auth/callback`,
          code_verifier: p.verifier,
        });
        tokens = readTokenResponse(body, null);
      } catch {
        tokens = null;
      }
      if (tokens === null) {
        fail('AUTH_EXCHANGE_FAILED', 'EXCHANGE_FAILED', p.correlationId);
        return failed();
      }
      const check = establish(tokens, {
        clientId: deps.config.cognitoClientId,
        origin: 'managedLogin',
      });
      if (!check.ok) {
        fail('AUTH_TOKEN_REJECTED', check.reason, p.correlationId);
        return failed();
      }
      const returnTo = sanitizeReturnTarget(p.returnTo, deps.origin);
      deps.replaceUrl(returnTo);
      return { kind: 'signedIn', returnTo };
    },

    async getAccessToken() {
      const held = deps.store.get();
      if (held === null) throw new UnauthenticatedError();
      const exp = currentClaims?.accessExp;
      // A due token joins the in-flight refresh, or starts one (2.2).
      if (exp !== undefined && isRefreshDue(nowSeconds(), exp)) await refreshOnce();
      const fresh = deps.store.get();
      if (fresh === null) throw new UnauthenticatedError();
      return fresh.accessToken;
    },

    endSession,

    async signOut() {
      const refreshToken = deps.store.get()?.refreshToken ?? null;
      const clientId = sessionClientId;
      clearAll();
      if (refreshToken !== null) await revoke(refreshToken, clientId);
      deps.navigate(
        buildLogoutUrl({
          cognitoDomain: deps.config.cognitoDomain,
          clientId,
          logoutUri: `${deps.origin}/signed-out`,
        }),
      );
    },

    establishSession(tokens, options) {
      const check = establish(tokens, options);
      return check.ok ? { ok: true } : { ok: false, reason: check.reason };
    },
  };
}
