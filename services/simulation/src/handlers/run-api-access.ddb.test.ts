// Environment-dependent: DynamoDB Local (`pnpm --filter @simtj/simulation test:ddb`).
// Property 14: for every endpoint, caller claim shape, membership, project state and creator
// flag, the Run_Api answers as the reference model of `fixtures/authz-model-cases.json` says,
// and a denial changes nothing (Requirements 18.1 to 18.13, 18.15).
import { readFileSync } from 'node:fs';
import { type Run } from '@simtj/contracts';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryEcs } from '../adapters/memory/ecs.js';
import { MEMORY_STATE_MACHINE_ARN } from '../adapters/memory/sfn.js';
import type { ApiEvent } from '../api/http.js';
import { createdRun } from '../../test/fakes.js';
import { createStack, type LocalStack } from '../../test/local/tables.js';
import { MODEL_CASES_PATH, groupsOf, type ModelCase } from '../../test/support/authz-model.js';
import {
  ADMIN_SUB,
  DEFAULT_LIMITS,
  OUTSIDER_SUB,
  PROJECT_ID,
  RUNNER2_SUB,
  RUNNER_SUB,
  SCENARIO_ID,
  apiEvent,
  createRunBody,
  makeApi,
  postRun,
  type Api,
} from '../../test/world.js';
import { buildRunItem } from '../store/items.js';
import { runCancel, type RunCancelDeps } from './run-cancel.js';
import { runCreate } from './run-create.js';
import { runRead } from './run-read.js';

const cases = JSON.parse(readFileSync(MODEL_CASES_PATH, 'utf8')) as ModelCase[];
const GHOST_PROJECT = 'prj-ghost';
const GHOST_SCENARIO = 'scn-ghost';
let stack: LocalStack;
let api: Api;
let cancelDeps: RunCancelDeps;
let iteration = 0;

beforeAll(async () => {
  stack = await createStack();
  api = await makeApi({
    db: stack.db,
    limits: { ...DEFAULT_LIMITS, maxConcurrentRuns: '1000000', maxRunsPerUserPerDay: '1000000' },
  });
  // A scenario whose project has no Project item, for the "absent" project state.
  await stack.db.putItem({
    PK: `SCENARIO#${GHOST_SCENARIO}`,
    SK: 'VERSION#v000001',
    projectId: GHOST_PROJECT,
  });
  cancelDeps = {
    ...api.deps,
    ecs: new MemoryEcs(api.callLog),
    stateMachineArn: MEMORY_STATE_MACHINE_ARN,
    sleep: () => Promise.resolve(),
    random: () => 0,
  };
});
afterAll(async () => {
  await stack.destroy();
});

/** The caller: members and the Admin are fixed subs; the claim shape is the case's. */
function callerSub(c: ModelCase): string {
  return c.isMember ? RUNNER_SUB : c.claims === 'simtj-admin' ? ADMIN_SUB : OUTSIDER_SUB;
}

function withClaims(event: ApiEvent, c: ModelCase): ApiEvent {
  const groups = groupsOf(c.claims);
  const claims: Record<string, unknown> = { sub: callerSub(c) };
  if (groups !== undefined) claims['cognito:groups'] = groups;
  return {
    ...event,
    requestContext: { ...event.requestContext, authorizer: { jwt: { claims } } },
  };
}

const SUCCESS_STATUS: Record<ModelCase['endpoint'], number> = {
  'POST /runs': 202,
  'GET /runs/{runId}': 200,
  'GET /runs/{runId}/results': 409, // the seeded run is RUNNING: allowed, but nothing to show
  'POST /runs/{runId}/cancel': 202,
  'GET /scenarios/{scenarioId}/runs': 200,
};

async function invoke(c: ModelCase): Promise<number> {
  const n = iteration++;
  const projectId = c.project === 'ABSENT' ? GHOST_PROJECT : PROJECT_ID;
  await stack.db.updateItem({
    key: { PK: `PROJECT#${PROJECT_ID}`, SK: 'META' },
    set: { deleting: c.project === 'DELETING' },
  });
  const runId = `run-p14-${String(n)}`;
  const run: Run = createdRun(runId, {
    projectId,
    scenarioId: SCENARIO_ID,
    scenarioVersionId: 'v000001',
    networkRevisionId: 'net-0001',
    demandRevisionId: 'demand-0001',
    createdBy: c.isCreator ? callerSub(c) : RUNNER2_SUB,
    status: 'RUNNING',
  });
  if (c.endpoint !== 'POST /runs' && c.endpoint !== 'GET /scenarios/{scenarioId}/runs') {
    await stack.db.putItem(buildRunItem(run));
  }
  api.callLog.clear();
  switch (c.endpoint) {
    case 'POST /runs': {
      const event = postRun(createRunBody({ projectId }), {
        key: `idem-p14-${String(n).padStart(8, '0')}-abc`,
      });
      return (await runCreate(api.deps, withClaims(event, c))).statusCode;
    }
    case 'GET /runs/{runId}':
    case 'GET /runs/{runId}/results':
      return (
        await runRead(
          api.deps,
          withClaims(apiEvent({ routeKey: c.endpoint, pathParameters: { runId } }), c),
        )
      ).statusCode;
    case 'POST /runs/{runId}/cancel':
      return (
        await runCancel(
          cancelDeps,
          withClaims(apiEvent({ routeKey: c.endpoint, pathParameters: { runId } }), c),
        )
      ).statusCode;
    case 'GET /scenarios/{scenarioId}/runs':
      return (
        await runRead(
          api.deps,
          withClaims(
            apiEvent({
              routeKey: c.endpoint,
              pathParameters: { scenarioId: c.project === 'ABSENT' ? GHOST_SCENARIO : SCENARIO_ID },
            }),
            c,
          ),
        )
      ).statusCode;
  }
}

describe('Feature: simulation-lifecycle', () => {
  it('property 14: Run_Api access follows the Permission_Matrix model (DDB) (Validates: Requirements 7.1, 14.1, 14.2, 14.4, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.15)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...cases), async (c) => {
        const status = await invoke(c);
        if (c.expected === 'ALLOW') {
          expect(status).toBe(SUCCESS_STATUS[c.endpoint]);
          return;
        }
        expect(status).toBe(Number(c.expected));
        // A denial changes nothing: no write, no object, no execution, no stop.
        expect(api.callLog.ofKind('db.write').filter((e) => e.ok)).toHaveLength(0);
        expect(api.callLog.ofKind('db.transact')).toHaveLength(0);
        expect(api.callLog.ofKind('s3.put')).toHaveLength(0);
        expect(api.callLog.ofKind('sfn.start')).toHaveLength(0);
        expect(api.callLog.ofKind('sfn.stop')).toHaveLength(0);
        expect(api.callLog.ofKind('ecs.stop')).toHaveLength(0);
      }),
    );
  });

  it('the committed model has allowed and denied cases for every endpoint', () => {
    for (const endpoint of new Set(cases.map((c) => c.endpoint))) {
      const outcomes = new Set(cases.filter((c) => c.endpoint === endpoint).map((c) => c.expected));
      expect(outcomes).toEqual(new Set(['ALLOW', '403', '404']));
    }
  });

  it('every case of the committed model gets its documented answer (exhaustive)', async () => {
    for (const c of cases) {
      const status = await invoke(c);
      expect(status, JSON.stringify(c)).toBe(
        c.expected === 'ALLOW' ? SUCCESS_STATUS[c.endpoint] : Number(c.expected),
      );
    }
  });
});
