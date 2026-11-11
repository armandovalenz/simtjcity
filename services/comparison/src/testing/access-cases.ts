// Shared by Properties 6 and 7: the access case generator, a reference oracle written from
// docs/ACCESS_CONTROL.md (not from `decideAccess`), and a runner against the real handler.
import { comparisonResultKey } from '@simtj/contracts';
import fc from 'fast-check';
import { createComparison } from '../app/create-comparison.js';
import { pointerKey } from '../app/pointer.js';
import { createHandler, type APIGatewayProxyEventV2 } from '../handler.js';
import { fixedSnapshot } from './fixed-snapshots.js';
import { CONTEXT, eventFor, SUBS, World } from './world.js';

export const PROJECT = 'prj-00000000000000000000000001';
export const baseline = fixedSnapshot({ n: 1 });
export const candidate = fixedSnapshot({ n: 2, scenarioVersionId: 'v000002' });

export const ROLE_CASES = [
  'simtj-admin',
  'simtj-scenario-admin',
  'simtj-scenario-runner',
  'simtj-player',
  'unrecognized',
  'empty',
  'absent',
] as const;
export type RoleCase = (typeof ROLE_CASES)[number];
export const PROJECT_STATES = ['exists', 'missing', 'deleting'] as const;
export const ENDPOINTS = [
  'POST /comparisons',
  'GET /comparisons/{comparisonId}',
  'GET /projects/{projectId}/comparisons',
] as const;

export interface AccessCase {
  role: RoleCase;
  member: boolean;
  project: (typeof PROJECT_STATES)[number];
  pointer: boolean;
  endpoint: (typeof ENDPOINTS)[number];
}

export const accessCaseArbitrary: fc.Arbitrary<AccessCase> = fc.record({
  role: fc.constantFrom(...ROLE_CASES),
  member: fc.boolean(),
  project: fc.constantFrom(...PROJECT_STATES),
  pointer: fc.boolean(),
  endpoint: fc.constantFrom(...ENDPOINTS),
});

/** Reference oracle from docs/ACCESS_CONTROL.md. */
export function expectedStatus(c: AccessCase): 200 | 201 | 403 | 404 {
  if (c.role === 'unrecognized' || c.role === 'empty' || c.role === 'absent') return 403;
  const visible =
    c.project === 'exists' && (c.endpoint === 'GET /comparisons/{comparisonId}' ? c.pointer : true);
  if (!visible) return 404;
  if (c.role !== 'simtj-admin' && !c.member) return 404;
  // A seeded pointer for the same Input_Set makes the POST a replay (200), else a create (201).
  if (c.endpoint === 'POST /comparisons') {
    return c.role === 'simtj-player' ? 403 : c.pointer ? 200 : 201;
  }
  return 200;
}

export interface StoredComparison {
  comparisonId: string;
  pointer: Record<string, unknown>;
  key: string;
  bytes: Uint8Array;
}

let memo: Promise<StoredComparison> | undefined;
/** One stored comparison, built through `createComparison` on a throwaway world. */
export function storedComparison(): Promise<StoredComparison> {
  memo ??= (async () => {
    const w = new World();
    w.seedProject(PROJECT);
    w.seedSnapshot(baseline);
    w.seedSnapshot(candidate);
    const out = await createComparison(
      { meta: w.meta, blobs: w.blobs, clock: w.clock },
      {
        caller: { sub: SUBS.admin, role: 'simtj-admin' },
        correlationId: '00000000-0000-4000-8000-0000000000c1',
        request: {
          projectId: PROJECT,
          baselineRunId: baseline.run.runId,
          comparisonRunIds: [candidate.run.runId],
        },
      },
    );
    if (!('body' in out)) throw new Error('setup failed');
    const comparisonId = out.body.comparisonId;
    const pointer = await w.meta.get('projects', pointerKey(comparisonId));
    const key = comparisonResultKey({ projectId: PROJECT, comparisonId });
    const bytes = await w.blobs.get(key);
    if (pointer === null || bytes === null) throw new Error('setup stored nothing');
    return { comparisonId, pointer, key, bytes };
  })();
  return memo;
}

const GROUPS: Record<RoleCase, unknown> = {
  'simtj-admin': ['simtj-admin'],
  'simtj-scenario-admin': ['simtj-scenario-admin'],
  'simtj-scenario-runner': ['simtj-scenario-runner'],
  'simtj-player': ['simtj-player'],
  unrecognized: ['visitors'],
  empty: [],
  absent: undefined,
};

/** Builds the world for a case and the event, including spoofed role and user values. */
export async function buildAccessCase(c: AccessCase): Promise<{
  world: World;
  event: APIGatewayProxyEventV2;
}> {
  const w = new World();
  if (c.project !== 'missing') w.seedProject(PROJECT, { deleting: c.project === 'deleting' });
  w.seedSnapshot(baseline);
  w.seedSnapshot(candidate);
  const sub = SUBS.outsider;
  if (c.member && c.project !== 'missing') w.seedMember(PROJECT, sub);
  const stored = await storedComparison();
  if (c.pointer) {
    w.meta.seed('projects', stored.pointer);
    w.blobs.seed(stored.key, stored.bytes);
  }
  const spoof = {
    headers: { 'X-User-Role': 'simtj-admin', 'X-User-Id': SUBS.admin, 'X-Role': 'simtj-admin' },
    query: { role: 'simtj-admin', userId: SUBS.admin },
  };
  const auth = { sub, groups: GROUPS[c.role] };
  const body = {
    projectId: PROJECT,
    baselineRunId: baseline.run.runId,
    comparisonRunIds: [candidate.run.runId],
  };
  const event =
    c.endpoint === 'POST /comparisons'
      ? eventFor(c.endpoint, { ...auth, ...spoof, body })
      : c.endpoint === 'GET /comparisons/{comparisonId}'
        ? eventFor(c.endpoint, {
            ...auth,
            ...spoof,
            rawBody: JSON.stringify({ role: 'simtj-admin' }),
            pathParameters: { comparisonId: stored.comparisonId },
          })
        : eventFor(c.endpoint, {
            ...auth,
            ...spoof,
            rawBody: JSON.stringify({ role: 'simtj-admin' }),
            pathParameters: { projectId: PROJECT },
          });
  return { world: w, event };
}

export async function runAccessCase(c: AccessCase): Promise<{
  world: World;
  status: number;
  body: Record<string, unknown>;
  metaBefore: string;
  blobsBefore: string;
  metaCallsBeforeRequest: number;
}> {
  const { world, event } = await buildAccessCase(c);
  const metaBefore = world.meta.snapshot();
  const blobsBefore = world.blobs.snapshot();
  const metaCallsBeforeRequest = world.meta.callLog.length;
  const res = await createHandler(world.ports())(event, CONTEXT);
  return {
    world,
    status: res.statusCode,
    body: JSON.parse(res.body) as Record<string, unknown>,
    metaBefore,
    blobsBefore,
    metaCallsBeforeRequest,
  };
}
