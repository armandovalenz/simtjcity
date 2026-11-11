// Test harness for the controller: a stub Api_Client, a fake transport, a fake clock and a real
// App_Event_Bus. TEST USE ONLY. Nothing here talks to AWS; a "connection" is a `FakeTransport`
// connection, not an IoT Core session.
import type { Run } from '@simtj/contracts';
import { buildRunTopics } from '@simtj/realtime/topics';
import type { ApiClient, ApiResult, RuntimeConfig } from '../../../../shared';
import { createEventBus } from '../../../../shared/events/event-bus';
import type { RunStateSnapshot } from '../../../../shared/events/run-state-snapshot';
import { createRecordingLogger } from '../../../../shared/logging/testing';
import { encodeEvent } from '../../model/testing/run-event-arbitraries';
import { createControllerCore, type ControllerPlatform, type CoreDeps } from '../controller-core';
import { createFakeClock, type FakeClock } from './fake-clock';
import { createFakeTransport, type FakeTransport } from './fake-transport';

export const TEST_RUN_ID = 'run-abc';
export const TEST_PROJECT_ID = 'prj-abc';
export const TEST_SUB = '0b1c2d3e-0000-4000-8000-000000000001';
export const TEST_CORRELATION_ID = '11111111-2222-4333-8444-555555555555';
export const TEST_EPOCH0_MS = 1_900_000_000_000;
export const TEST_TOKEN_TTL_SECONDS = 3_600;

const b64url = (v: unknown): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

/** An unsigned, test-only access token. */
export function makeAccessToken(o: {
  sub?: string;
  role?: string | null;
  groups?: readonly string[];
  exp: number;
  nonce?: string;
}): string {
  const groups = o.groups ?? (o.role === null ? [] : [o.role ?? 'simtj-scenario-runner']);
  return `${b64url({ alg: 'none' })}.${b64url({
    sub: o.sub ?? TEST_SUB,
    exp: o.exp,
    jti: o.nonce ?? 'n',
    'cognito:groups': groups,
  })}.signature-${o.nonce ?? 'n'}`;
}

export function makeRun(status: Run['status'], over: Partial<Record<string, unknown>> = {}): Run {
  return {
    runId: TEST_RUN_ID,
    projectId: TEST_PROJECT_ID,
    status,
    correlationId: TEST_CORRELATION_ID,
    ...(status === 'SUCCEEDED'
      ? { resultManifestS3Key: 'projects/prj-abc/runs/run-abc/result-manifest.json' }
      : {}),
    ...(status === 'FAILED'
      ? { failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'x' } }
      : {}),
    ...over,
  } as unknown as Run;
}

export const okRun = (run: Run): ApiResult<Run> => ({
  ok: true,
  status: 200,
  data: run,
  correlationId: TEST_CORRELATION_ID,
});

export const failedRead = (code: string, status = 503, retryable = true): ApiResult<Run> =>
  ({
    ok: false,
    error: {
      envelope: { code, message: 'x', correlationId: TEST_CORRELATION_ID, retryable },
      status,
      source: 'server',
    },
  }) as unknown as ApiResult<Run>;

type Scripted = ApiResult<Run> | (() => Promise<ApiResult<Run>>);

export interface FakeApi extends ApiClient {
  readonly calls: Array<{ path: string; params?: Record<string, string> }>;
  /** Queue answers for the next reads; once empty, `fallback` answers. */
  script(...answers: Scripted[]): void;
  fallback: ApiResult<Run>;
}

export function createFakeApi(fallback: ApiResult<Run>): FakeApi {
  const queue: Scripted[] = [];
  const api: FakeApi = {
    calls: [],
    fallback,
    script: (...a) => {
      queue.push(...a);
    },
    send: ((endpoint: { path: string }, args?: { params?: Record<string, string> }) => {
      api.calls.push({
        path: endpoint.path,
        ...(args?.params !== undefined ? { params: args.params } : {}),
      });
      const next = queue.shift() ?? api.fallback;
      return Promise.resolve(typeof next === 'function' ? next() : next);
    }) as ApiClient['send'],
    clearCache: () => undefined,
    invalidate: () => undefined,
  };
  return api;
}

export const TEST_CONFIG = {
  envName: 'dev',
  iotEndpoint: 'abc123-ats.iot.us-west-2.amazonaws.com',
} as unknown as RuntimeConfig;

export interface Harness {
  core: ReturnType<typeof createControllerCore>;
  deps: CoreDeps;
  platform: ControllerPlatform;
  bus: ReturnType<typeof createEventBus>;
  logger: ReturnType<typeof createRecordingLogger>;
  transport: FakeTransport;
  clock: FakeClock;
  api: FakeApi;
  labels: Array<'LIVE' | null>;
  snapshots: Array<RunStateSnapshot>;
  tokens: string[];
  topics: { events: string; telemetry: string };
  /** Token served by `getAccessToken` (change it to simulate a refresh). */
  setToken(token: string): void;
  tokenCalls(): number;
  expNow(): number;
  emit(connectionIndex: number, topic: 'events' | 'telemetry', event: unknown): void;
  flush(rounds?: number): Promise<void>;
  /** Advances the fake clock in small steps, letting pending promises settle in between. */
  advance(ms: number, step?: number): Promise<void>;
}

export function createHarness(
  o: {
    initial?: ApiResult<Run>;
    role?: string | null;
    random?: () => number;
    getAccessToken?: () => Promise<string>;
  } = {},
): Harness {
  const clock = createFakeClock(1_000);
  const transport = createFakeTransport();
  const logger = createRecordingLogger();
  const bus = createEventBus(logger);
  const api = createFakeApi(o.initial ?? okRun(makeRun('RUNNING')));
  const labels: Array<'LIVE' | null> = [];
  const snapshots: RunStateSnapshot[] = [];
  const epoch0 = TEST_EPOCH0_MS;
  const epochMs = (): number => epoch0 + (clock.nowMs() - 1_000);
  const exp = epoch0 / 1000 + TEST_TOKEN_TTL_SECONDS;
  let token = makeAccessToken({
    role: o.role === undefined ? 'simtj-scenario-runner' : o.role,
    exp,
  });
  let tokenCalls = 0;
  let randomCalls = 0;
  const platform: ControllerPlatform = {
    transport,
    clock,
    epochMs,
    setTimer: (atMs, fn) => clock.setTimer(atMs, fn),
    random: o.random ?? (() => 0.5),
    randomBytes: (n) => {
      randomCalls += 1;
      return Uint8Array.from({ length: n }, (_, i) => (i + randomCalls) % 256);
    },
    setLiveLabel: (_bus, v) => {
      labels.push(v);
    },
  };
  const deps: CoreDeps = {
    projectId: TEST_PROJECT_ID,
    runId: TEST_RUN_ID,
    bus,
    api,
    getAccessToken:
      o.getAccessToken ??
      (() => {
        tokenCalls += 1;
        return Promise.resolve(token);
      }),
    logger,
    config: TEST_CONFIG,
    ...platform,
  };
  bus.subscribe('realtime.runState', (s) => {
    if (s !== null) snapshots.push(s);
  });
  const core = createControllerCore(deps, (s) => {
    bus.set('realtime.runState', s);
  });
  const topics = buildRunTopics('dev', TEST_PROJECT_ID, TEST_RUN_ID);
  const flush = async (rounds = 12): Promise<void> => {
    // Every step of the fakes settles through microtasks only, so no real timer is needed.
    for (let i = 0; i < rounds * 20; i += 1) await Promise.resolve();
  };
  return {
    core,
    deps,
    platform,
    bus,
    logger,
    transport,
    clock,
    api,
    labels,
    snapshots,
    tokens: [],
    topics,
    setToken: (t) => {
      token = t;
    },
    tokenCalls: () => tokenCalls,
    expNow: () => exp,
    emit: (i, topic, event) => {
      transport.connections[i]?.emit(topics[topic], encodeEvent(event));
    },
    flush,
    advance: async (ms, step = 250) => {
      let left = ms;
      while (left > 0) {
        const d = Math.min(step, left);
        clock.advance(d);
        left -= d;
        await flush();
      }
    },
  };
}
