// Api_Client (Requirements 5, 1.15, 17.16, 17.20): the only way the shell and features call the API.
import {
  ERROR_CODE_TABLE,
  parseContract,
  toErrorEnvelope,
  type ErrorCode,
  type Role,
} from '@simtj/contracts';
import type { RuntimeConfig } from '../config/runtime-config';
import { newCorrelationId, newIdempotencyKey } from '../ids';
import type { ClientLogger } from '../logging/types';
import { classifyErrorBody, gatewayEnvelope } from './classify-error';
import type { EndpointDef } from './define-endpoint';
import { buildRequestHeaders, WRITE_METHODS } from './headers';
import { cacheKey, createResponseCache, isCacheable } from './response-cache';
import { MAX_RETRIES, retryDelayMs } from './retry';
import type { ApiResult, ClientError, SendArgs } from './types';

/** The part of the Auth_Module the client uses. */
export interface ApiAuth {
  getAccessToken(): Promise<string>;
  endSession(reason: 'expired' | 'refreshFailed'): void;
}

/** The part of the `SessionSnapshot` the client reads. */
export interface ApiSessionView {
  role: Role | null;
  claims: { userSub: string } | null;
}

export interface ApiClient {
  send<Req, Res>(endpoint: EndpointDef<Req, Res>, args?: SendArgs<Req>): Promise<ApiResult<Res>>;
  clearCache(): void;
  invalidate(pathPrefix: string): void;
}

export interface ApiClientDeps {
  config: Pick<RuntimeConfig, 'apiBaseUrl'>;
  auth: ApiAuth;
  session: () => ApiSessionView;
  fetchFn: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  logger: ClientLogger;
  /** Source of new Correlation_Ids and Idempotency-Keys; defaults to `crypto.randomUUID()`. */
  newId?: () => string;
}

export const REQUEST_TIMEOUT_MS = 30_000;

interface CachedResponse {
  status: number;
  data: unknown;
}

type Attempt =
  | { kind: 'response'; status: number; body: unknown }
  | { kind: 'network'; callerAborted: boolean }
  | { kind: 'noToken' };

function clientError(
  code: ErrorCode,
  correlationId: string,
  status: number | null = null,
): ClientError {
  return {
    envelope: {
      code,
      message: 'Client error.',
      correlationId,
      retryable: ERROR_CODE_TABLE[code].retryable,
    },
    status,
    source: 'client',
  };
}

function fail<T>(error: ClientError): ApiResult<T> {
  return { ok: false, error };
}

function substitutePath(
  def: EndpointDef<unknown, unknown>,
  params: Record<string, string> | undefined,
): string | null {
  const failures: string[] = [];
  const path = def.path.replace(/\{(\w+)\}/g, (_whole, name: string) => {
    const value = params?.[name];
    const schema = def.params?.[name];
    if (value === undefined || schema === undefined || !schema.safeParse(value).success) {
      failures.push(name);
      return '';
    }
    return encodeURIComponent(value);
  });
  return failures.length === 0 ? path : null;
}

function readBody(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function createApiClient(deps: ApiClientDeps): ApiClient {
  const newId = deps.newId;
  const correlationFactory = (): string => (newId ? newId() : newCorrelationId());
  const keyFactory = (): string => (newId ? newId() : newIdempotencyKey());
  const cache = createResponseCache<CachedResponse>();

  async function attemptOnce(
    method: string,
    url: string,
    headersBase: { correlationId: string; idempotencyKey: string | null },
    body: string | undefined,
    signal: AbortSignal | undefined,
  ): Promise<Attempt> {
    let accessToken: string;
    try {
      accessToken = await deps.auth.getAccessToken();
    } catch {
      return { kind: 'noToken' };
    }
    const controller = new AbortController();
    const onCallerAbort = (): void => {
      controller.abort();
    };
    if (signal?.aborted === true) return { kind: 'network', callerAborted: true };
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = setTimeout(() => {
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const init: RequestInit = {
        method,
        headers: buildRequestHeaders({
          accessToken,
          correlationId: headersBase.correlationId,
          idempotencyKey: headersBase.idempotencyKey,
          hasBody: body !== undefined,
        }),
        signal: controller.signal,
      };
      if (body !== undefined) init.body = body;
      const response = await deps.fetchFn(url, init);
      const text = await response.text();
      return { kind: 'response', status: response.status, body: readBody(text) };
    } catch {
      return { kind: 'network', callerAborted: isAborted(signal) };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  async function send<Req, Res>(
    def: EndpointDef<Req, Res>,
    args: SendArgs<Req> = {},
  ): Promise<ApiResult<Res>> {
    const correlationId = args.correlationId ?? correlationFactory();
    const session = deps.session();

    // 17.16: no Current_Role, no request.
    if (session.role === null) return fail(clientError('FORBIDDEN', correlationId));

    const path = substitutePath(def, args.params);
    if (path === null) return fail(clientError('VALIDATION_ERROR', correlationId));

    // 5.8: validate the request body before anything is sent.
    let body: string | undefined;
    if (def.request !== undefined) {
      const parsed = parseContract(def.request, args.body);
      if (!parsed.ok) {
        return fail({
          envelope: toErrorEnvelope(parsed.issues, correlationId),
          status: null,
          source: 'client',
        });
      }
      body = JSON.stringify(parsed.value);
    } else if (args.body !== undefined) {
      body = JSON.stringify(args.body);
    }

    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(args.query ?? {})) query.set(name, String(value));
    const queryString = query.toString();
    const relativeUrl = queryString === '' ? path : `${path}?${queryString}`;
    const url = `${deps.config.apiBaseUrl}${relativeUrl}`;

    const userSub = session.claims?.userSub ?? null;
    const useCache = userSub !== null && isCacheable(def.method, def.path, def.cache);
    const key = userSub === null ? '' : cacheKey(userSub, def.method, relativeUrl);
    if (useCache) {
      const hit = cache.get(key);
      if (hit !== undefined) {
        return { ok: true, status: hit.status, data: hit.data as Res, correlationId };
      }
    }

    const idempotencyKey = WRITE_METHODS.has(def.method)
      ? (args.idempotencyKey ?? keyFactory())
      : null;

    for (let attempt = 0; ; attempt += 1) {
      const outcome = await attemptOnce(
        def.method,
        url,
        { correlationId, idempotencyKey },
        body,
        args.signal,
      );

      let error: ClientError;
      let callerAborted = false;
      if (outcome.kind === 'noToken') {
        return fail(clientError('UNAUTHENTICATED', correlationId));
      } else if (outcome.kind === 'network') {
        callerAborted = outcome.callerAborted;
        error = {
          envelope: gatewayEnvelope(503, correlationId),
          status: null,
          source: 'network',
        };
      } else if (def.success.includes(outcome.status)) {
        // Do not cache if the session ended or changed while the request was in flight.
        const stillSameUser = deps.session().claims?.userSub === userSub;
        return finishSuccess(
          def,
          outcome.status,
          outcome.body,
          correlationId,
          useCache && stillSameUser,
          key,
        );
      } else {
        const classified = classifyErrorBody(outcome.status, outcome.body, correlationId);
        error = {
          envelope: classified.envelope,
          status: outcome.status,
          source: classified.source,
        };
      }

      if (error.envelope.retryable && !callerAborted) {
        if (attempt < MAX_RETRIES) {
          await deps.sleep(retryDelayMs(attempt as 0 | 1 | 2, deps.random));
          continue;
        }
        deps.logger.warn('API_RETRY_EXHAUSTED', {
          correlationId,
          failureCategory: error.envelope.code,
        });
      }
      if (error.envelope.code === 'UNAUTHENTICATED') {
        cache.clear();
        deps.auth.endSession('expired');
      }
      return fail(error);
    }
  }

  function finishSuccess<Req, Res>(
    def: EndpointDef<Req, Res>,
    status: number,
    json: unknown,
    correlationId: string,
    useCache: boolean,
    key: string,
  ): ApiResult<Res> {
    let data: unknown = null;
    if (def.responseSchema !== undefined) {
      const parsed = def.responseSchema.safeParse(json);
      if (!parsed.success) return fail(invalidResponse(status, correlationId));
      data = parsed.data;
    } else if (def.response !== null) {
      const parsed = parseContract(def.response, json);
      if (!parsed.ok) return fail(invalidResponse(status, correlationId));
      data = parsed.value;
    }
    if (useCache) cache.set(key, { status, data });
    if (def.method !== 'GET') cache.invalidate(resourcePrefix(def.path));
    return { ok: true, status, data: data as Res, correlationId };
  }

  return {
    send,
    clearCache: () => {
      cache.clear();
    },
    invalidate: (pathPrefix) => {
      cache.invalidate(pathPrefix);
    },
  };
}

/** The first path segment: `/projects/{projectId}/members` → `/projects`. */
function resourcePrefix(path: string): string {
  const first = path.split('/')[1] ?? '';
  return `/${first}`;
}

function invalidResponse(status: number, correlationId: string): ClientError {
  return clientError('VALIDATION_ERROR', correlationId, status);
}

/** Read `aborted` through a call so TypeScript does not keep the earlier pre-flight narrowing. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}
