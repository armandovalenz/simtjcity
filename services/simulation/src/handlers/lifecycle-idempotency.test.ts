// Property 31: every Lifecycle_Handler, invoked a second time with the same input, leaves the
// same run item, the same counters, no new event and no new S3 object (Requirement 6.3).
import { runInputKey, type Run, type RunStatus } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createdRun, CORRELATION_ID } from '../../test/fakes.js';
import {
  makeLifeWorld,
  seedRun,
  stateInputFor,
  taskStop,
  transitionDeps,
  type LifeWorld,
} from '../../test/lifecycle-world.js';
import { buildOutputSet, outputSetSpecArb } from '../../test/support/output-set.js';
import { seedZonaRun } from '../../test/support/zona-world.js';
import { activeRunsKey, runKey } from '../store/items.js';
import type { PatchValidationIssue } from '../ports/patch-validator.js';
import { runFailureHandler } from './run-failure-handler.js';
import { runFinalizer } from './run-finalizer.js';
import { runReconciler } from './run-reconciler.js';
import { runValidator } from './run-validator.js';

const NON_TERMINAL: readonly RunStatus[] = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
];
const encoder = new TextEncoder();
const EMPTY_PATCH = encoder.encode(
  JSON.stringify({
    schemaVersion: '1.0.0',
    baseNetworkRevisionId: 'net-fixture-zona-rio-v1',
    operations: [],
  }),
);

async function snapshot(w: LifeWorld, runId: string) {
  return {
    run: await w.db.getItem(runKey(runId), { consistent: true }),
    active: await w.db.getItem(activeRunsKey(), { consistent: true }),
    events: w.events.events.length,
    puts: w.callLog.ofKind('s3.put').length,
    writes: w.callLog.ofKind('db.write').filter((c) => c.ok).length,
    objects: w.objects.objects.size,
  };
}

const handlerArb = fc.constantFrom('validator', 'finalizer', 'failure', 'reconciler');
const corruptionArb = fc.option(fc.nat(1000), { nil: undefined });

describe('Feature: simulation-lifecycle', () => {
  it('property 31: Lifecycle handlers are idempotent under retry (Validates: Requirements 6.3)', async () => {
    await fc.assert(
      fc.asyncProperty(
        handlerArb,
        fc.constantFrom(...NON_TERMINAL),
        fc.integer({ min: 0, max: 143 }),
        outputSetSpecArb,
        corruptionArb,
        fc.constantFrom('States.Timeout', 'States.Runtime', 'Lambda.ServiceException', 'ECS.Boom'),
        fc.constantFrom('FAILED', 'TIMED_OUT', 'ABORTED'),
        fc.boolean(),
        fc.boolean(),
        async (
          handler,
          status,
          exitCode,
          spec,
          corrupt,
          errorName,
          executionStatus,
          cancel,
          issue,
        ) => {
          const w = makeLifeWorld();
          let runId: string;
          let call: () => Promise<unknown>;

          if (handler === 'validator') {
            const z = await seedZonaRun(w, EMPTY_PATCH);
            if (status !== 'CREATED') {
              await w.db.updateItem({ key: runKey(z.run.runId), set: { status } });
            }
            runId = z.run.runId;
            const issues: PatchValidationIssue[] = issue
              ? [
                  {
                    code: 'UNKNOWN_REFERENCE',
                    severity: 'ERROR',
                    opId: 'op-1',
                    affectedIds: ['e1'],
                  },
                ]
              : [];
            call = () =>
              runValidator(
                {
                  ...transitionDeps(w),
                  objects: w.objects,
                  validator: { validate: () => ({ kind: 'ISSUES', issues }) },
                },
                z.state,
              );
          } else if (handler === 'finalizer') {
            const set = buildOutputSet(spec);
            const run: Run = {
              ...set.run,
              status,
              resultManifestChecksum: set.manifestChecksum,
            };
            await seedRun(w, run);
            for (const [key, body] of set.files) {
              if (corrupt !== undefined && key === set.keys[corrupt % set.keys.length]) continue;
              w.objects.seed(key, body);
            }
            w.objects.seed(
              runInputKey({ projectId: run.projectId, runId: run.runId, name: 'run-input.json' }),
              JSON.stringify(set.input),
            );
            runId = run.runId;
            const state = stateInputFor(run, { task: taskStop({ exitCode }) });
            call = () =>
              runFinalizer(
                {
                  ...transitionDeps(w),
                  objects: w.objects,
                  metrics: w.metrics,
                  prices: w.prices,
                  environment: 'test',
                },
                state,
                true,
              );
          } else {
            const run = createdRun('run-idemp0001', {
              status,
              correlationId: CORRELATION_ID,
              ...(cancel ? { cancelRequestedAt: '2026-01-01T00:00:01.000Z' } : {}),
              ecsTaskArn: 'arn:aws:ecs:us-west-2:123456789012:task/simtj/abc123',
            });
            await seedRun(w, run);
            runId = run.runId;
            call =
              handler === 'failure'
                ? () =>
                    runFailureHandler(
                      {
                        ...transitionDeps(w),
                        ecs: w.ecs,
                        metrics: w.metrics,
                        prices: w.prices,
                        environment: 'test',
                      },
                      { ...stateInputFor(run), error: { Error: errorName, Cause: 'x' } },
                    )
                : () =>
                    runReconciler(transitionDeps(w), {
                      detail: { name: run.runId, status: executionStatus },
                    });
          }

          const first = await call();
          const afterFirst = await snapshot(w, runId);
          const stops = w.ecs.stopped.length;
          const second = await call();
          const afterSecond = await snapshot(w, runId);

          // The same item, the same counter, no new event, no new object, no new write.
          expect(afterSecond).toEqual(afterFirst);
          expect(w.ecs.stopped.length).toBe(stops);
          // The answer to the state machine is stable too, except that a reconciler
          // report distinguishes "changed" from "unchanged".
          if (handler !== 'reconciler') expect(second).toEqual(first);
        },
      ),
    );
  });
});
