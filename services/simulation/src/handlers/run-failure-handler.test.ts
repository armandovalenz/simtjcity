import type { Run, RunStatus } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { createdRun, CORRELATION_ID } from '../../test/fakes.js';
import {
  makeLifeWorld,
  seedRun,
  stateInputFor,
  type LifeWorld,
} from '../../test/lifecycle-world.js';
import { activeRunsKey, runFromItem, runKey } from '../store/items.js';
import { runFailureHandler, type RunFailureHandlerDeps } from './run-failure-handler.js';

const TASK_ARN = 'arn:aws:ecs:us-west-2:123456789012:task/simtj/abc123';

const depsOf = (w: LifeWorld): RunFailureHandlerDeps => ({
  db: w.db,
  clock: w.clock,
  events: w.events,
  log: w.log,
  ecs: w.ecs,
  metrics: w.metrics,
  prices: w.prices,
  environment: 'test',
});

async function setup(status: RunStatus, extra: Partial<Run> = {}) {
  const w = makeLifeWorld();
  const run = createdRun('run-failhandler1', { status, ...extra });
  await seedRun(w, run);
  return { w, run };
}

const stored = async (w: LifeWorld, runId: string): Promise<Run> =>
  runFromItem((await w.db.getItem(runKey(runId), { consistent: true })) as never);

const failureInput = (run: Run, error: string, extra: Record<string, unknown> = {}) =>
  stateInputFor(
    { ...run, correlationId: CORRELATION_ID },
    { error: { Error: error, Cause: 'x' }, ...extra },
  );

describe('run-failure-handler', () => {
  it('stops the ECS task and writes FAILED / TIMEOUT for States.Timeout (6.9)', async () => {
    const { w, run } = await setup('RUNNING', { ecsTaskArn: TASK_ARN });
    const out = await runFailureHandler(depsOf(w), failureInput(run, 'States.Timeout'));
    expect(out).toEqual({ failure: { status: 'FAILED' } });
    expect(w.ecs.stopped).toEqual([{ taskArn: TASK_ARN, reason: 'simtj:timeout' }]);
    expect((await stored(w, run.runId)).failure).toMatchObject({
      category: 'TIMEOUT',
      code: 'SERVICE_UNAVAILABLE',
    });
    expect((await w.db.getItem(activeRunsKey()))?.['activeRuns']).toBe(0);
  });

  it('still writes FAILED when stopping the task fails', async () => {
    const { w, run } = await setup('RUNNING', { ecsTaskArn: TASK_ARN });
    w.ecs.stopTask = () => Promise.reject(new Error('AccessDenied arn:aws:ecs:secret'));
    await runFailureHandler(depsOf(w), failureInput(run, 'States.Timeout'));
    expect((await stored(w, run.runId)).status).toBe('FAILED');
    expect(w.log.calls.some((c) => c.event === 'STOP_TASK_FAILED')).toBe(true);
    // The error text of the failed call is not logged.
    expect(JSON.stringify(w.log.calls)).not.toContain('AccessDenied');
  });

  it.each([
    'Lambda.ServiceException',
    'States.Runtime',
    'States.TaskFailed',
    'ECS.AmazonECSException',
    'Whatever',
  ])('writes FAILED / INFRASTRUCTURE_ERROR for %s without stopping a task', async (error) => {
    const { w, run } = await setup('PREPARING', { ecsTaskArn: TASK_ARN });
    await runFailureHandler(depsOf(w), failureInput(run, error));
    expect((await stored(w, run.runId)).failure).toMatchObject({
      category: 'INFRASTRUCTURE_ERROR',
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(w.ecs.stopped).toHaveLength(0);
  });

  it('writes CANCELLED instead of FAILED when a cancel was requested', async () => {
    const { w, run } = await setup('RUNNING', { cancelRequestedAt: '2026-01-01T00:00:05.000Z' });
    const out = await runFailureHandler(depsOf(w), failureInput(run, 'States.TaskFailed'));
    expect(out.failure.status).toBe('CANCELLED');
    expect((await stored(w, run.runId)).failure).toBeUndefined();
  });

  it.each(['SUCCEEDED', 'FAILED', 'CANCELLED'] as const)(
    'leaves a %s run alone',
    async (status) => {
      const { w, run } = await setup(status, {
        ...(status === 'SUCCEEDED'
          ? {
              resultManifestS3Key:
                'projects/prj-tijuana/runs/run-failhandler1/outputs/manifest.json',
              runFingerprint: `sha256:${'a'.repeat(64)}` as never,
            }
          : {}),
        ...(status === 'FAILED'
          ? { failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'x' } }
          : {}),
      });
      const before = await w.db.getItem(runKey(run.runId));
      const out = await runFailureHandler(depsOf(w), failureInput(run, 'States.Timeout'));
      expect(out.failure.status).toBe(status);
      expect(await w.db.getItem(runKey(run.runId))).toEqual(before);
      expect(w.ecs.stopped).toHaveLength(0);
      expect(w.log.calls.some((c) => c.event === 'ALREADY_TERMINAL')).toBe(true);
    },
  );

  it('never writes SUCCEEDED, whatever the error', async () => {
    const { w, run } = await setup('FINALIZING');
    await runFailureHandler(depsOf(w), failureInput(run, 'States.Runtime'));
    expect((await stored(w, run.runId)).status).toBe('FAILED');
  });

  it('records measurements when the input carries the task description', async () => {
    const { w, run } = await setup('RUNNING', { ecsTaskArn: TASK_ARN });
    await runFailureHandler(
      depsOf(w),
      failureInput(run, 'States.Timeout', {
        task: {
          exitCode: null,
          startedAt: '2026-01-01T00:00:10.000Z',
          stoppedAt: '2026-01-01T00:01:10.000Z',
          cpu: 1024,
          memory: 4096,
        },
      }),
    );
    expect((await stored(w, run.runId)).measurements).toMatchObject({
      wallClockSeconds: 60,
      queueSeconds: 10,
    });
  });
});
