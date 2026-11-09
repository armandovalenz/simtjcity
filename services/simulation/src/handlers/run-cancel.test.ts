import type { Run, RunStatus } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryEcs } from '../adapters/memory/ecs.js';
import { MEMORY_STATE_MACHINE_ARN } from '../adapters/memory/sfn.js';
import { createdRun } from '../../test/fakes.js';
import {
  ADMIN_SUB,
  OUTSIDER_SUB,
  PLAYER_SUB,
  PROJECT_ID,
  RUNNER2_SUB,
  RUNNER_SUB,
  SCENARIO_ID,
  apiEvent,
  makeApi,
  parseJson,
  type Api,
} from '../../test/world.js';
import { activeRunsKey, buildRunItem, runFromItem, runKey } from '../store/items.js';
import { runCancel, executionArnFor, type RunCancelDeps } from './run-cancel.js';

const TASK_ARN = 'arn:aws:ecs:us-west-2:123456789012:task/simtj/abc123';
const RUN_ID = 'run-cancelme0001';

async function setup(status: RunStatus = 'RUNNING', extra: Partial<Run> = {}) {
  const api = await makeApi();
  const run = createdRun(RUN_ID, {
    projectId: PROJECT_ID,
    scenarioId: SCENARIO_ID,
    scenarioVersionId: 'v000001',
    networkRevisionId: 'net-0001',
    demandRevisionId: 'demand-0001',
    createdBy: RUNNER_SUB,
    status,
    ...extra,
  });
  await api.db.putItem(buildRunItem(run));
  await api.db.putItem({ ...activeRunsKey(), activeRuns: 1 });
  api.callLog.clear();
  const ecs = new MemoryEcs(api.callLog);
  const sleeps: number[] = [];
  const deps: RunCancelDeps = {
    ...api.deps,
    ecs,
    stateMachineArn: MEMORY_STATE_MACHINE_ARN,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => 0,
  };
  return { api, deps, ecs, sleeps, run };
}

const cancelEvent = (sub: string, groups: unknown = ['simtj-scenario-runner'], runId = RUN_ID) =>
  apiEvent({
    routeKey: 'POST /runs/{runId}/cancel',
    sub,
    groups,
    pathParameters: { runId },
  });

const stored = async (api: Api): Promise<Run> =>
  runFromItem((await api.db.getItem(runKey(RUN_ID), { consistent: true })) as never);

describe('run-cancel', () => {
  it('cancels an owned non-terminal run: 202, CANCELLED, both stops called (6.4)', async () => {
    const { api, deps, ecs } = await setup('RUNNING', {
      executionArn: 'arn:aws:states:us-west-2:123456789012:execution:m:run-cancelme0001',
      ecsTaskArn: TASK_ARN,
    });
    const result = await runCancel(deps, cancelEvent(RUNNER_SUB));
    expect(result.statusCode).toBe(202);
    expect(parseJson<Run>(result).status).toBe('CANCELLED');
    const run = await stored(api);
    expect(run.status).toBe('CANCELLED');
    expect(run.cancelRequestedAt).toBeDefined();
    expect(run.failure).toBeUndefined();
    expect(api.sfn.stopped).toEqual([
      'arn:aws:states:us-west-2:123456789012:execution:m:run-cancelme0001',
    ]);
    expect(ecs.stopped).toEqual([{ taskArn: TASK_ARN, reason: 'simtj:cancel' }]);
    expect((await api.db.getItem(activeRunsKey()))?.['activeRuns']).toBe(0);
    expect(api.events.events.map((e) => e.event.type)).toEqual(['run.stage', 'run.completed']);
  });

  it('derives the execution ARN from the state machine when none was stored, and skips the task when unset', async () => {
    const { api, deps, ecs } = await setup('QUEUED');
    const result = await runCancel(deps, cancelEvent(RUNNER_SUB));
    expect(result.statusCode).toBe(202);
    expect(api.sfn.stopped).toEqual([executionArnFor(MEMORY_STATE_MACHINE_ARN, RUN_ID)]);
    expect(ecs.stopped).toHaveLength(0);
  });

  it.each(['SUCCEEDED', 'FAILED', 'CANCELLED'] as const)(
    'answers 200 with the run unchanged when it is already %s (6.5)',
    async (status) => {
      const { api, deps, ecs } = await setup(status, {
        ...(status === 'SUCCEEDED'
          ? {
              resultManifestS3Key: `projects/${PROJECT_ID}/runs/${RUN_ID}/outputs/manifest.json`,
              runFingerprint: `sha256:${'a'.repeat(64)}` as never,
            }
          : {}),
        ...(status === 'FAILED'
          ? { failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'x' } }
          : {}),
      });
      const before = await api.db.getItem(runKey(RUN_ID));
      const result = await runCancel(deps, cancelEvent(RUNNER_SUB));
      expect(result.statusCode).toBe(200);
      expect(parseJson<Run>(result).status).toBe(status);
      expect(await api.db.getItem(runKey(RUN_ID))).toEqual(before);
      expect(api.sfn.stopped).toHaveLength(0);
      expect(ecs.stopped).toHaveLength(0);
    },
  );

  it("refuses a Scenario Runner on another user's run: 403, nothing written or stopped (18.9)", async () => {
    const { api, deps, ecs } = await setup('RUNNING', { ecsTaskArn: TASK_ARN });
    const before = await api.db.getItem(runKey(RUN_ID));
    api.callLog.clear();
    const result = await runCancel(deps, cancelEvent(RUNNER2_SUB));
    expect(result.statusCode).toBe(403);
    expect(parseJson<{ code: string }>(result).code).toBe('FORBIDDEN');
    expect(await api.db.getItem(runKey(RUN_ID))).toEqual(before);
    expect(api.callLog.entries).toHaveLength(0);
    expect(ecs.stopped).toHaveLength(0);
  });

  it('refuses a 3D Player (no run.cancel) with 403 and a non-member with 404', async () => {
    const { deps } = await setup('RUNNING');
    expect((await runCancel(deps, cancelEvent(PLAYER_SUB, ['simtj-3d-player']))).statusCode).toBe(
      403,
    );
    expect((await runCancel(deps, cancelEvent(OUTSIDER_SUB))).statusCode).toBe(404);
  });

  it('lets an Admin cancel any run (18.8)', async () => {
    const { api, deps } = await setup('RUNNING');
    const result = await runCancel(deps, cancelEvent(ADMIN_SUB, ['simtj-admin']));
    expect(result.statusCode).toBe(202);
    expect((await stored(api)).status).toBe('CANCELLED');
  });

  it('still answers 202 when the stop calls fail, after 3 attempts each with jitter', async () => {
    const { api, deps, ecs, sleeps } = await setup('RUNNING', { ecsTaskArn: TASK_ARN });
    let sfnCalls = 0;
    let ecsCalls = 0;
    api.sfn.stopExecution = () => {
      sfnCalls++;
      return Promise.reject(new Error('ThrottlingException arn:aws:states:secret'));
    };
    ecs.stopTask = () => {
      ecsCalls++;
      return Promise.reject(new Error('boom'));
    };
    const result = await runCancel(deps, cancelEvent(RUNNER_SUB));
    expect(result.statusCode).toBe(202);
    expect(sfnCalls).toBe(3);
    expect(ecsCalls).toBe(3);
    expect(sleeps).toHaveLength(4); // two waits between three attempts, for each call
    expect(JSON.stringify(api.log.calls)).not.toContain('ThrottlingException');
    expect((await stored(api)).status).toBe('CANCELLED');
  });

  it('answers 200 when the run finished between the read and the cancel write (6.5)', async () => {
    const { api, deps } = await setup('RUNNING');
    const inner = deps.db;
    let raced = false;
    const racing: RunCancelDeps = {
      ...deps,
      db: {
        getItem: (k, o) => inner.getItem(k, o),
        putItem: (i, o) => inner.putItem(i, o),
        transactWrite: (w) => inner.transactWrite(w),
        query: (q) => inner.query(q),
        updateItem: async (u) => {
          if (!raced && u.set?.['cancelRequestedAt'] !== undefined) {
            raced = true;
            await inner.updateItem({
              key: u.key,
              set: {
                status: 'FAILED',
                failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'x' },
              },
            });
          }
          return inner.updateItem(u);
        },
      },
    };
    const result = await runCancel(racing, cancelEvent(RUNNER_SUB));
    expect(result.statusCode).toBe(200);
    expect(parseJson<Run>(result).status).toBe('FAILED');
    expect(api.sfn.stopped).toHaveLength(0);
  });

  it('rejects a malformed run ID with 400 and an unknown run with 404', async () => {
    const { deps } = await setup('RUNNING');
    expect((await runCancel(deps, cancelEvent(RUNNER_SUB, undefined, '../x'))).statusCode).toBe(
      400,
    );
    expect(
      (await runCancel(deps, cancelEvent(RUNNER_SUB, undefined, 'run-doesnotexist'))).statusCode,
    ).toBe(404);
  });

  it('denies a caller with no role or a missing token before reading the run', async () => {
    const { api, deps } = await setup('RUNNING');
    api.callLog.clear();
    const result = await runCancel(
      deps,
      apiEvent({
        routeKey: 'POST /runs/{runId}/cancel',
        noClaims: true,
        pathParameters: { runId: RUN_ID },
      }),
    );
    expect(result.statusCode).toBe(403);
    expect(api.callLog.entries).toHaveLength(0);
  });
});
