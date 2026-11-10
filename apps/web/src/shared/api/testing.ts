// Test doubles for the Api_Client: a recording fake `fetch` and a client factory. Test use only.
import type { Role } from '@simtj/contracts';
import { createRecordingLogger, type RecordingLogger } from '../logging/testing';
import { createApiClient, type ApiClient, type ApiSessionView } from './api-client';

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export type FakeResponder = (call: FetchCall, callIndex: number) => Response | Promise<Response>;

export interface FakeFetch {
  fetchFn: typeof fetch;
  calls: FetchCall[];
}

/** A `fetch` that records each call and answers with `responder`. A thrown error is a network failure. */
export function createFakeFetch(responder: FakeResponder): FakeFetch {
  const calls: FetchCall[] = [];
  const fetchFn = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const call: FetchCall = {
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      method: init?.method ?? 'GET',
      headers: { ...((init?.headers as Record<string, string> | undefined) ?? {}) },
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    return Promise.resolve(responder(call, calls.length - 1));
  }) as typeof fetch;
  return { fetchFn, calls };
}

export function jsonResponse(status: number, body?: unknown): Response {
  return body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
}

export interface TestApiOptions {
  fetchFn: typeof fetch;
  role?: Role | null;
  userSub?: string;
  apiBaseUrl?: string;
  /** Token per call index; defaults to `token-<n>`. */
  token?: (callIndex: number) => string;
  random?: () => number;
  newId?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

export interface TestApi {
  client: ApiClient;
  logger: RecordingLogger;
  sleeps: number[];
  endSessionCalls: Array<'expired' | 'refreshFailed'>;
  setSession(view: ApiSessionView): void;
}

export const TEST_API_BASE_URL = 'https://api.example.invalid';
export const TEST_USER_SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

export function createTestApi(o: TestApiOptions): TestApi {
  const logger = createRecordingLogger();
  const sleeps: number[] = [];
  const endSessionCalls: Array<'expired' | 'refreshFailed'> = [];
  let session: ApiSessionView = {
    role: o.role === undefined ? 'simtj-admin' : o.role,
    claims: { userSub: o.userSub ?? TEST_USER_SUB },
  };
  let tokenCalls = 0;
  const client = createApiClient({
    config: { apiBaseUrl: o.apiBaseUrl ?? TEST_API_BASE_URL },
    auth: {
      getAccessToken: () => {
        const n = tokenCalls;
        tokenCalls += 1;
        return Promise.resolve(o.token ? o.token(n) : `token-${String(n)}`);
      },
      endSession: (reason) => {
        endSessionCalls.push(reason);
      },
    },
    session: () => session,
    fetchFn: o.fetchFn,
    sleep:
      o.sleep ??
      ((ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      }),
    random: o.random ?? (() => 0.5),
    logger,
    ...(o.newId ? { newId: o.newId } : {}),
  });
  return {
    client,
    logger,
    sleeps,
    endSessionCalls,
    setSession: (view) => {
      session = view;
    },
  };
}
