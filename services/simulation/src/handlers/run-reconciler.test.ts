import type { Run, RunStatus } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { createdRun } from '../../test/fakes.js';
import {
  makeLifeWorld,
  seedRun,
  transitionDeps,
  type LifeWorld,
} from '../../test/lifecycle-world.js';
import { runFromItem, runKey } from '../store/items.js';
import { runReconciler } from './run-reconciler.js';

const RUN_ID = 'run-reconciler1';
const event = (status: string, name: string = RUN_ID) => ({
  'detail-type': 'Step Functions Execution Status Change',
  detail: { name, status, executionArn: 'arn:aws:states:us-west-2:123456789012:execution:m:x' },
});

async function setup(status: RunStatus, extra: Partial<Run> = {}) {
  const w = makeLifeWorld();
  const run = createdRun(RUN_ID, { status, ...extra });
  await seedRun(w, run);
  return { w, run };
}
const stored = async (w: LifeWorld): Promise<Run> =>
  runFromItem((await w.db.getItem(runKey(RUN_ID), { consistent: true })) as never);

const terminal: Partial<Record<RunStatus, Partial<Run>>> = {
  SUCCEEDED: {
    resultManifestS3Key: `projects/prj-tijuana/runs/${RUN_ID}/outputs/manifest.json`,
    runFingerprint: `sha256:${'a'.repeat(64)}` as never,
  },
  FAILED: { failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'x' } },
  CANCELLED: {},
};

describe('run-reconciler: execution status × cancel flag × run state (6.11)', () => {
  const executionStatuses = [
    ['FAILED', 'INFRASTRUCTURE_ERROR'],
    ['TIMED_OUT', 'TIMEOUT'],
    ['ABORTED', 'INFRASTRUCTURE_ERROR'],
  ] as const;
  for (const [execution, category] of executionStatuses) {
    for (const cancelRequested of [false, true]) {
      it(`${execution}, cancel ${cancelRequested ? 'requested' : 'not requested'}, non-terminal run`, async () => {
        const { w } = await setup(
          'RUNNING',
          cancelRequested ? { cancelRequestedAt: '2026-01-01T00:00:01.000Z' } : {},
        );
        const out = await runReconciler(transitionDeps(w), event(execution));
        const run = await stored(w);
        if (cancelRequested) {
          expect(out).toEqual({ outcome: 'CANCELLED' });
          expect(run.status).toBe('CANCELLED');
          expect(run.failure).toBeUndefined();
        } else {
          expect(out).toEqual({ outcome: 'FAILED' });
          expect(run.status).toBe('FAILED');
          expect(run.failure?.category).toBe(category);
        }
      });
      for (const status of ['SUCCEEDED', 'FAILED', 'CANCELLED'] as const) {
        it(`${execution}, cancel ${cancelRequested ? 'requested' : 'not requested'}, ${status} run is untouched`, async () => {
          const { w } = await setup(status, {
            ...terminal[status],
            ...(cancelRequested ? { cancelRequestedAt: '2026-01-01T00:00:01.000Z' } : {}),
          });
          const before = await w.db.getItem(runKey(RUN_ID));
          const out = await runReconciler(transitionDeps(w), event(execution));
          expect(out).toEqual({ outcome: 'UNCHANGED' });
          expect(await w.db.getItem(runKey(RUN_ID))).toEqual(before);
          expect(w.events.events).toHaveLength(0);
        });
      }
    }
  }

  it.each(['CREATED', 'VALIDATING', 'QUEUED', 'PREPARING', 'RUNNING', 'FINALIZING'] as const)(
    'fails a run that is %s when its execution failed',
    async (status) => {
      const { w } = await setup(status);
      await runReconciler(transitionDeps(w), event('FAILED'));
      expect((await stored(w)).status).toBe('FAILED');
    },
  );

  it('logs and ignores a malformed detail.name', async () => {
    const { w } = await setup('RUNNING');
    const before = await w.db.getItem(runKey(RUN_ID));
    for (const name of ['../etc/passwd', 'run-', 42]) {
      const out = await runReconciler(transitionDeps(w), event('FAILED', name as never));
      expect(out).toEqual({ outcome: 'IGNORED' });
    }
    expect(await runReconciler(transitionDeps(w), { detail: { status: 'FAILED' } })).toEqual({
      outcome: 'IGNORED',
    });
    expect(await w.db.getItem(runKey(RUN_ID))).toEqual(before);
    expect(w.log.calls.filter((c) => c.event === 'RECONCILER_BAD_NAME')).toHaveLength(4);
  });

  it('ignores an execution status it does not handle and an unknown run', async () => {
    const { w } = await setup('RUNNING');
    expect(await runReconciler(transitionDeps(w), event('SUCCEEDED'))).toEqual({
      outcome: 'IGNORED',
    });
    expect(await runReconciler(transitionDeps(w), event('FAILED', 'run-nosuchrun1'))).toEqual({
      outcome: 'IGNORED',
    });
    expect((await stored(w)).status).toBe('RUNNING');
  });
});
