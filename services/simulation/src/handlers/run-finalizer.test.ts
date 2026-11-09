import { runInputKey, runOutputKey, type Run, type RunStatus } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  FAKE_SUMO_VERSION,
  buildOutputSet,
  type OutputSet,
  type OutputSetSpec,
} from '../../test/support/output-set.js';
import { CORRELATION_ID } from '../../test/fakes.js';
import {
  makeLifeWorld,
  seedRun,
  stateInputFor,
  taskStop,
  type LifeWorld,
} from '../../test/lifecycle-world.js';
import { activeRunsKey, runFromItem, runKey } from '../store/items.js';
import { runFinalizer, type RunFinalizerDeps } from './run-finalizer.js';

const SPEC: OutputSetSpec = {
  seed: 42,
  durationSeconds: 600,
  chunkCount: 2,
  extras: [{ name: 'stats.xml', body: '<statistics/>' }],
  metricValues: [10, 2, 30, 400, 1.5],
  configSeed: 5,
  interventionsSeed: 3,
  unroutable: false,
};

function depsOf(w: LifeWorld): RunFinalizerDeps {
  return {
    db: w.db,
    clock: w.clock,
    events: w.events,
    log: w.log,
    objects: w.objects,
    metrics: w.metrics,
    prices: w.prices,
    environment: 'test',
  };
}

/** A run at `status` with the outputs of `set` in the object store (unless `outputs` is false). */
async function setup(
  status: RunStatus = 'RUNNING',
  options: { spec?: OutputSetSpec; outputs?: boolean; checksum?: boolean } = {},
): Promise<{ w: LifeWorld; set: OutputSet; run: Run }> {
  const w = makeLifeWorld();
  const set = buildOutputSet(options.spec ?? SPEC);
  const run: Run = {
    ...set.run,
    status,
    ...(options.checksum === false ? {} : { resultManifestChecksum: set.manifestChecksum }),
  };
  await seedRun(w, run);
  if (options.outputs !== false) {
    for (const [key, body] of set.files) w.objects.seed(key, body);
  }
  w.objects.seed(
    runInputKey({ projectId: run.projectId, runId: run.runId, name: 'run-input.json' }),
    JSON.stringify(set.input),
  );
  return { w, set, run };
}

const stored = async (w: LifeWorld, runId: string): Promise<Run> => {
  const item = await w.db.getItem(runKey(runId), { consistent: true });
  if (item === undefined) throw new Error('run missing');
  return runFromItem(item);
};

const input = (run: Run, extra: Record<string, unknown>) =>
  stateInputFor({ ...run, correlationId: CORRELATION_ID }, extra);

describe('run-finalizer', () => {
  it('SUCCEEDED with both pointers and measurements for exit 0 and a valid output set (5.9)', async () => {
    const { w, set, run } = await setup();
    const out = await runFinalizer(depsOf(w), input(run, { task: taskStop() }), true);
    expect(out).toEqual({ finalization: { status: 'SUCCEEDED' } });
    const after = await stored(w, run.runId);
    expect(after.status).toBe('SUCCEEDED');
    expect(after.resultManifestS3Key).toBe(set.manifestKey);
    expect(after.runFingerprint).toBe(set.manifest.runFingerprint);
    expect(after.measurements).toMatchObject({ wallClockSeconds: 600, queueSeconds: 10 });
    expect(after.measurements?.estimatedCostUsd).toBeGreaterThan(0);
    expect(after.failure).toBeUndefined();
    // The counter is released exactly once, and the stage and completed events went out.
    expect((await w.db.getItem(activeRunsKey()))?.['activeRuns']).toBe(0);
    expect(w.events.events.map((e) => e.event.type)).toEqual([
      'run.stage',
      'run.stage',
      'run.completed',
    ]);
    expect(w.metrics.values.map((v) => v.name)).toEqual(['wallClockSeconds', 'estimatedCostUsd']);
  });

  it.each([
    [2, 'INPUT_MISSING', 'INTERNAL_ERROR'],
    [3, 'VALIDATION_FAILED', 'VALIDATION_ERROR'],
    [4, 'SUMO_ERROR', 'INTERNAL_ERROR'],
    [5, 'TIMEOUT', 'SERVICE_UNAVAILABLE'],
    [6, 'INFRASTRUCTURE_ERROR', 'SERVICE_UNAVAILABLE'],
    [1, 'SUMO_ERROR', 'INTERNAL_ERROR'],
    [143, 'SUMO_ERROR', 'INTERNAL_ERROR'],
    [137, 'SUMO_ERROR', 'INTERNAL_ERROR'],
  ])('maps container exit %i to %s (5.2)', async (exitCode, category, code) => {
    const { w, run } = await setup('RUNNING', { outputs: false });
    const out = await runFinalizer(depsOf(w), input(run, { task: taskStop({ exitCode }) }), false);
    expect(out.finalization.status).toBe('FAILED');
    const after = await stored(w, run.runId);
    expect(after.failure).toMatchObject({ category, code });
    expect(after.resultManifestS3Key).toBeUndefined();
  });

  it('reads the exit code from the Cause of a States.TaskFailed error (R-12)', async () => {
    const { w, run } = await setup('RUNNING', { outputs: false });
    const cause = JSON.stringify({
      Containers: [{ ExitCode: 4 }],
      StartedAt: '2026-01-01T00:00:10.000Z',
      StoppedAt: '2026-01-01T00:02:10.000Z',
      TaskArn: 'arn:aws:ecs:us-west-2:123456789012:task/simtj/abc123',
    });
    await runFinalizer(
      depsOf(w),
      input(run, { taskFailure: { Error: 'States.TaskFailed', Cause: cause } }),
      false,
    );
    expect((await stored(w, run.runId)).failure?.category).toBe('SUMO_ERROR');
  });

  it('maps a null exit code (the task never ran a container) to INFRASTRUCTURE_ERROR', async () => {
    const { w, run } = await setup('RUNNING', { outputs: false });
    await runFinalizer(
      depsOf(w),
      input(run, {
        taskFailure: {
          Error: 'States.TaskFailed',
          Cause: '{"StoppedReason":"CannotPullContainerError"}',
        },
      }),
      false,
    );
    expect((await stored(w, run.runId)).failure).toMatchObject({
      category: 'INFRASTRUCTURE_ERROR',
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('fails a fake-engine manifest when allowFakeEngine is false (16.4)', async () => {
    const { w, run } = await setup();
    expect(buildOutputSet(SPEC).manifest.sumoVersion).toBe(FAKE_SUMO_VERSION);
    await runFinalizer(depsOf(w), input(run, { task: taskStop() }), false);
    const after = await stored(w, run.runId);
    expect(after.status).toBe('FAILED');
    expect(after.failure).toEqual({
      category: 'MANIFEST_INVALID',
      code: 'INTERNAL_ERROR',
      message: 'Result check failed: FAKE_ENGINE.',
    });
    expect(after.resultManifestS3Key).toBeUndefined();
  });

  it('moves the run to FINALIZING before it reads any output (5.1)', async () => {
    const { w, run } = await setup();
    const statusAtRead: (string | undefined)[] = [];
    const realGet = w.objects.get.bind(w.objects);
    w.objects.get = async (key: string) => {
      statusAtRead.push((await w.db.getItem(runKey(run.runId)))?.['status'] as string | undefined);
      return realGet(key);
    };
    await runFinalizer(depsOf(w), input(run, { task: taskStop() }), true);
    expect(statusAtRead.length).toBeGreaterThan(0);
    expect(new Set(statusAtRead)).toEqual(new Set(['FINALIZING']));
  });

  it('uses runner-failure.json only when its exitCode is the container exit code', async () => {
    const { w, run } = await setup('RUNNING', { outputs: false });
    const report = (exitCode: number) =>
      JSON.stringify({
        schemaVersion: '1.0.0',
        runId: run.runId,
        exitCode,
        category: 'VALIDATION_FAILED',
        code: 'UNKNOWN_REFERENCE',
        detailCode: 'STOP_UNPLACEABLE',
        message: 'Transit stop stop-a cannot be placed on a bus edge.',
      });
    const key = runOutputKey({
      projectId: run.projectId,
      runId: run.runId,
      name: 'runner-failure.json',
    });
    // A report for exit 4 next to a container that exited 3 is ignored.
    w.objects.seed(key, report(4));
    await runFinalizer(depsOf(w), input(run, { task: taskStop({ exitCode: 3 }) }), false);
    expect((await stored(w, run.runId)).failure).toMatchObject({
      category: 'VALIDATION_FAILED',
      code: 'VALIDATION_ERROR',
    });

    // The matching report supplies the code and the templated message.
    const second = await setup('RUNNING', { outputs: false });
    second.w.objects.seed(key, report(3));
    await runFinalizer(
      depsOf(second.w),
      input(second.run, { task: taskStop({ exitCode: 3 }) }),
      false,
    );
    expect((await stored(second.w, second.run.runId)).failure).toEqual({
      category: 'VALIDATION_FAILED',
      code: 'UNKNOWN_REFERENCE',
      message: 'Transit stop stop-a cannot be placed on a bus edge.',
    });
  });

  it('fails a run whose task stopped before SUMO started, straight from QUEUED', async () => {
    const { w, run } = await setup('QUEUED', { outputs: false });
    const out = await runFinalizer(
      depsOf(w),
      input(run, { task: taskStop({ exitCode: 2 }) }),
      false,
    );
    expect(out.finalization.status).toBe('FAILED');
    expect((await stored(w, run.runId)).failure?.category).toBe('INPUT_MISSING');
    // No FINALIZING stage was published.
    const stages = w.events.events.flatMap((e) => (e.event.type === 'run.stage' ? [e.event] : []));
    expect(JSON.stringify(stages)).not.toContain('FINALIZING');
  });

  it('is a no-op for a run that is already terminal', async () => {
    const { w, run } = await setup('CANCELLED', { outputs: false });
    const before = await w.db.getItem(runKey(run.runId));
    const out = await runFinalizer(depsOf(w), input(run, { task: taskStop() }), true);
    expect(out).toEqual({ finalization: { status: 'CANCELLED' } });
    expect(await w.db.getItem(runKey(run.runId))).toEqual(before);
    expect(w.events.events).toHaveLength(0);
  });

  it('fails with MANIFEST_MISSING when exit 0 left no manifest', async () => {
    const { w, run } = await setup('RUNNING', { outputs: false });
    await runFinalizer(depsOf(w), input(run, { task: taskStop() }), true);
    expect((await stored(w, run.runId)).failure?.message).toBe(
      'Result check failed: MANIFEST_MISSING.',
    );
  });

  it('fails with MANIFEST_CHECKSUM when the runner never recorded the manifest checksum', async () => {
    const { w, run } = await setup('RUNNING', { checksum: false });
    await runFinalizer(depsOf(w), input(run, { task: taskStop() }), true);
    expect((await stored(w, run.runId)).failure?.message).toBe(
      'Result check failed: MANIFEST_CHECKSUM.',
    );
  });

  it('rejects a malformed state input (a state machine defect) without writing', async () => {
    const { w, run } = await setup();
    await expect(
      runFinalizer(depsOf(w), { ...input(run, {}), runId: 'not-a-run' }, true),
    ).rejects.toThrow('the state input is not valid');
    expect((await stored(w, run.runId)).status).toBe('RUNNING');
  });

  it('records no cost and keeps the durations when the prices cannot be read', async () => {
    const { w, run } = await setup();
    w.prices = { getPrices: () => Promise.reject(new Error('ssm down')) };
    await runFinalizer(depsOf(w), input(run, { task: taskStop() }), true);
    const after = await stored(w, run.runId);
    expect(after.status).toBe('SUCCEEDED');
    expect(after.measurements).toEqual({
      wallClockSeconds: 600,
      queueSeconds: 10,
      costIsEstimate: true,
    });
    expect(w.log.calls.some((c) => c.event === 'PRICE_UNAVAILABLE')).toBe(true);
  });

  it('writes the same terminal state when invoked twice with the same input (6.3)', async () => {
    const { w, run } = await setup();
    const call = () => runFinalizer(depsOf(w), input(run, { task: taskStop() }), true);
    await call();
    const afterFirst = await w.db.getItem(runKey(run.runId));
    const eventsAfterFirst = w.events.events.length;
    const putsBefore = w.callLog.ofKind('s3.put').length;
    await call();
    expect(await w.db.getItem(runKey(run.runId))).toEqual(afterFirst);
    expect(w.events.events.length).toBe(eventsAfterFirst);
    expect(w.callLog.ofKind('s3.put').length).toBe(putsBefore);
  });
});
