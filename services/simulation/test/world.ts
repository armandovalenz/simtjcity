// A coherent in-memory world for Run_Api tests: one project with a member, a scenario with
// its first version, a READY study area, a READY demand revision and the two manifests in
// the object store, all built from the contracts' fixtures. Labelled fakes throughout.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACT_FIXTURES_DIR } from '@simtj/contracts/testing';
import { demandManifestKey, networkManifestKey, sha256Hex } from '@simtj/contracts';
import { CallLog } from '../src/adapters/memory/call-log.js';
import { TestClock } from '../src/adapters/memory/clock.js';
import { MemoryDb } from '../src/adapters/memory/db.js';
import { RecordingDb } from '../src/adapters/memory/recording-db.js';
import { SequenceIdSource } from '../src/adapters/memory/id-source.js';
import { MemoryMetrics } from '../src/adapters/memory/metrics.js';
import { MemoryObjectStore } from '../src/adapters/memory/object-store.js';
import { MemorySfn } from '../src/adapters/memory/sfn.js';
import { MemorySsm } from '../src/adapters/memory/ssm.js';
import { LimitsCache } from '../src/api/limits.js';
import type { RunApiDeps } from '../src/api/deps.js';
import type { ApiEvent } from '../src/api/http.js';
import type { Db } from '../src/ports/db.js';
import { RecordingLogger, RecordingPublisher } from './fakes.js';

export const ADMIN_SUB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const RUNNER_SUB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const RUNNER2_SUB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const PLAYER_SUB = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const OUTSIDER_SUB = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const PROJECT_ID = 'prj-zona-rio';
export const SCENARIO_ID = 'scn-zonario';
export const VERSION_ID = 'v000001';
export const AREA_ID = 'area-zona-rio';
export const NETWORK_ID = 'net-0001';
export const DEMAND_ID = 'demand-0001';
export const IDEMPOTENCY_KEY = 'idem-0123456789abcdef';
export const LIMITS_PREFIX = '/simtj/test/limits';
export const FLAG_NAME = '/simtj/test/flags/fallbackMode';
export const CURSOR_SECRET = 'test-cursor-secret';

export function fixture(contract: string, name: string): Record<string, unknown> {
  const path = join(CONTRACT_FIXTURES_DIR, 'valid', contract, '1.0.0', `${name}.json`);
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

export const DEFAULT_LIMITS: Readonly<Record<string, string>> = Object.freeze({
  maxConcurrentRuns: '5',
  maxRunsPerUserPerDay: '20',
  maxRunDurationSeconds: '7200',
  maxStudyAreaKm2: '4',
  maxUnroutableFraction: '0.02',
  runTaskTimeoutSeconds: '3600',
});

/** One namespace per `makeApi`, so runs created by different instances never share an ID. */
let apiCounter = 0;

export interface Api {
  readonly deps: RunApiDeps;
  readonly db: Db;
  readonly clock: TestClock;
  readonly objects: MemoryObjectStore;
  readonly sfn: MemorySfn;
  readonly ssm: MemorySsm;
  readonly log: RecordingLogger;
  readonly events: RecordingPublisher;
  readonly metrics: MemoryMetrics;
  readonly callLog: CallLog;
  readonly network: { key: string; bytes: Uint8Array };
  readonly demand: { key: string; bytes: Uint8Array };
}

export interface ApiOptions {
  readonly db?: Db;
  readonly callLog?: CallLog;
  readonly limits?: Readonly<Record<string, string>>;
  /** Value of the Fallback_Flag; `undefined` means the flag is not configured. */
  readonly fallback?: 'off' | 'precomputed';
  readonly clock?: TestClock;
  /** Use this `Db` for the reads of `makeApi` but skip seeding (the caller seeds). */
  readonly seed?: boolean;
}

/** Builds the deps and, unless `seed` is false, the world. */
export async function makeApi(options: ApiOptions = {}): Promise<Api> {
  const callLog = options.callLog ?? new CallLog();
  const clock = options.clock ?? new TestClock();
  const db: Db = new RecordingDb(options.db ?? new MemoryDb(), callLog);
  const objects = new MemoryObjectStore(clock, callLog);
  const sfn = new MemorySfn(callLog);
  const ssm = new MemorySsm();
  const log = new RecordingLogger();
  const events = new RecordingPublisher();
  const metrics = new MemoryMetrics();
  for (const [name, value] of Object.entries(options.limits ?? DEFAULT_LIMITS)) {
    ssm.parameters.set(`${LIMITS_PREFIX}/${name}`, value);
  }
  if (options.fallback !== undefined) ssm.parameters.set(FLAG_NAME, options.fallback);
  const deps: RunApiDeps = {
    db,
    objects,
    sfn,
    clock,
    ids: new SequenceIdSource(apiCounter++),
    log,
    metrics,
    events,
    limits: new LimitsCache(ssm, clock, {
      limitsPrefix: LIMITS_PREFIX,
      ...(options.fallback === undefined ? {} : { fallbackFlagName: FLAG_NAME }),
    }),
    cursorSecret: CURSOR_SECRET,
  };
  // The manifests are written before the log is read by any test.
  const networkDoc = fixture('network-revision-manifest', 'full');
  const demandDoc = fixture('demand-revision-manifest', 'ready');
  const networkKey = networkManifestKey({
    projectId: PROJECT_ID,
    areaId: AREA_ID,
    networkRevisionId: NETWORK_ID,
  });
  const demandKey = demandManifestKey({ projectId: PROJECT_ID, demandRevisionId: DEMAND_ID });
  const networkBytes = new TextEncoder().encode(JSON.stringify(networkDoc));
  const demandBytes = new TextEncoder().encode(JSON.stringify(demandDoc));
  const api: Api = {
    deps,
    db,
    clock,
    objects,
    sfn,
    ssm,
    log,
    events,
    metrics,
    callLog,
    network: { key: networkKey, bytes: networkBytes },
    demand: { key: demandKey, bytes: demandBytes },
  };
  if (options.seed !== false) await seedWorld(api);
  callLog.clear();
  return api;
}

/** Writes the project, members, scenario, version, area, demand pointer and manifests. */
export async function seedWorld(api: Api): Promise<void> {
  const { db } = api;
  const project = fixture('project', 'no-deleting');
  await db.putItem({ PK: `PROJECT#${PROJECT_ID}`, SK: 'META', ...project });
  for (const sub of [RUNNER_SUB, RUNNER2_SUB, PLAYER_SUB]) {
    await db.putItem({ PK: `PROJECT#${PROJECT_ID}`, SK: `MEMBER#${sub}`, userSub: sub });
  }
  const area = fixture('study-area', 'ready');
  await db.putItem({ PK: `PROJECT#${PROJECT_ID}`, SK: `AREA#${AREA_ID}`, ...area });
  const scenario = {
    ...fixture('scenario', 'basic'),
    projectId: PROJECT_ID,
    headVersionId: VERSION_ID,
    networkRevisionId: NETWORK_ID,
    areaId: AREA_ID,
  };
  await db.putItem({ PK: `PROJECT#${PROJECT_ID}`, SK: `SCENARIO#${SCENARIO_ID}`, ...scenario });
  const version = {
    ...fixture('scenario-version', 'user-first-version'),
    projectId: PROJECT_ID,
    networkRevisionId: NETWORK_ID,
    demandRevisionId: DEMAND_ID,
    interventionsChecksum: `sha256:${'1'.repeat(64)}`,
  };
  await db.putItem({ PK: `SCENARIO#${SCENARIO_ID}`, SK: `VERSION#${VERSION_ID}`, ...version });
  const pointer = {
    ...fixture('demand-pointer', 'ready'),
    manifestChecksum: `sha256:${sha256Hex(api.demand.bytes)}`,
  };
  await db.putItem({ PK: `PROJECT#${PROJECT_ID}`, SK: `DEMAND#${DEMAND_ID}`, ...pointer });
  api.objects.seed(api.network.key, api.network.bytes);
  api.objects.seed(api.demand.key, api.demand.bytes);
}

export function claimsOf(sub: string, groups: unknown): Record<string, unknown> {
  return { sub, 'cognito:groups': groups };
}

export interface EventOptions {
  readonly routeKey: string;
  readonly sub?: string;
  /** `cognito:groups`; defaults to the scenario-runner role. */
  readonly groups?: unknown;
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
  readonly pathParameters?: Record<string, string>;
  readonly query?: Record<string, string>;
  readonly noClaims?: boolean;
}

export function apiEvent(o: EventOptions): ApiEvent {
  return {
    routeKey: o.routeKey,
    headers: o.headers ?? {},
    ...(o.pathParameters === undefined ? {} : { pathParameters: o.pathParameters }),
    ...(o.query === undefined ? {} : { queryStringParameters: o.query }),
    ...(o.body === undefined
      ? {}
      : { body: typeof o.body === 'string' ? o.body : JSON.stringify(o.body) }),
    requestContext: {
      requestId: 'req-test-1',
      ...(o.noClaims === true
        ? {}
        : {
            authorizer: {
              jwt: {
                claims: claimsOf(o.sub ?? RUNNER_SUB, o.groups ?? ['simtj-scenario-runner']),
              },
            },
          }),
    },
  };
}

export const createRunBody = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  projectId: PROJECT_ID,
  scenarioId: SCENARIO_ID,
  scenarioVersionId: VERSION_ID,
  ...extra,
});

export function postRun(
  body: unknown = createRunBody(),
  o: Partial<EventOptions> & { key?: string } = {},
): ApiEvent {
  const { key, headers, ...rest } = o;
  return apiEvent({
    ...rest,
    routeKey: 'POST /runs',
    headers: { 'Idempotency-Key': key ?? IDEMPOTENCY_KEY, ...(headers ?? {}) },
    body,
  });
}

/** Test helper: the caller names the response shape it expects. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function parseJson<T = unknown>(result: { body: string }): T {
  return JSON.parse(result.body) as T;
}

/** A Db that answers "absent" for one key, to model a membership removed after a first call. */
export function hideItem(inner: Db, hidden: { PK: string; SK: string }): Db {
  const isHidden = (key: { PK: string; SK: string }): boolean =>
    key.PK === hidden.PK && key.SK === hidden.SK;
  return {
    getItem: (key, opts) => (isHidden(key) ? Promise.resolve(undefined) : inner.getItem(key, opts)),
    putItem: (item, opts) => inner.putItem(item, opts),
    updateItem: (update) => inner.updateItem(update),
    transactWrite: (writes) => inner.transactWrite(writes),
    query: (q) => inner.query(q),
  };
}
