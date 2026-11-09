// Environment-dependent: DynamoDB Local (`pnpm --filter @simtj/simulation test:ddb`).
// Property 5: the cancel handler, a finalizer success write, the failure handler and the
// reconciler race on one run; DynamoDB decides, and exactly one terminal status survives.
import { TERMINAL_RUN_STATUSES, runInputKey, type Run, type RunStatus } from '@simtj/contracts';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryEcs } from '../adapters/memory/ecs.js';
import { MEMORY_STATE_MACHINE_ARN } from '../adapters/memory/sfn.js';
import { createStack, type LocalStack } from '../../test/local/tables.js';
import { taskStop, stateInputFor } from '../../test/lifecycle-world.js';
import { buildOutputSet } from '../../test/support/output-set.js';
import {
  DEFAULT_LIMITS,
  PROJECT_ID,
  RUNNER_SUB,
  apiEvent,
  makeApi,
  type Api,
} from '../../test/world.js';
import { activeRunsKey, buildRunItem, runFromItem, runKey } from '../store/items.js';
import { runCancel, type RunCancelDeps } from './run-cancel.js';
import { runFailureHandler } from './run-failure-handler.js';
import { runFinalizer } from './run-finalizer.js';
import { runReconciler } from './run-reconciler.js';

let stack: LocalStack;
let api: Api;
let deps: RunCancelDeps;
let counter = 0;
const START_ACTIVE = 50;

beforeAll(async () => {
  stack = await createStack();
  api = await makeApi({ db: stack.db, limits: { ...DEFAULT_LIMITS, maxConcurrentRuns: '100000' } });
  deps = {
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

const ACTORS = ['cancel', 'finalizer', 'failure', 'reconciler'] as const;
type Actor = (typeof ACTORS)[number];
const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const scheduleArb = fc.record({
  actors: fc.uniqueArray(fc.constantFrom(...ACTORS), { minLength: 2, maxLength: 4 }),
  delays: fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 4, maxLength: 4 }),
  start: fc.constantFrom<RunStatus>('PREPARING', 'RUNNING', 'FINALIZING'),
  repeatFirst: fc.boolean(),
});

describe('Feature: simulation-lifecycle', () => {
  it('property 5: Concurrent terminal writers leave exactly one terminal status (DDB) (Validates: Requirements 6.6, 6.7)', async () => {
    await fc.assert(
      fc.asyncProperty(scheduleArb, async ({ actors, delays, start, repeatFirst }) => {
        const runId = `run-p5-${String(counter++)}`;
        const set = buildOutputSet({
          seed: 42,
          durationSeconds: 600,
          chunkCount: 1,
          extras: [],
          metricValues: [1],
          configSeed: 1,
          interventionsSeed: 1,
          unroutable: false,
          runId,
          projectId: PROJECT_ID,
        });
        const run: Run = {
          ...set.run,
          createdBy: RUNNER_SUB,
          status: start,
          ecsTaskArn: 'arn:aws:ecs:us-west-2:123456789012:task/simtj/abc123',
          resultManifestChecksum: set.manifestChecksum,
        };
        await stack.db.putItem(buildRunItem(run));
        await stack.db.putItem({ ...activeRunsKey(), activeRuns: START_ACTIVE });
        for (const [key, body] of set.files) api.objects.seed(key, body);
        api.objects.seed(
          runInputKey({ projectId: run.projectId, runId, name: 'run-input.json' }),
          JSON.stringify(set.input),
        );
        const publishedBefore = api.events.events.length;
        const state = stateInputFor(run);
        const transitionDeps = { db: api.db, clock: api.clock, events: api.events, log: api.log };

        const act = async (actor: Actor): Promise<void> => {
          switch (actor) {
            case 'cancel':
              await runCancel(
                deps,
                apiEvent({
                  routeKey: 'POST /runs/{runId}/cancel',
                  sub: RUNNER_SUB,
                  groups: ['simtj-scenario-runner'],
                  pathParameters: { runId },
                }),
              );
              return;
            case 'finalizer':
              await runFinalizer(
                {
                  ...transitionDeps,
                  objects: api.objects,
                  metrics: api.metrics,
                  prices: { getPrices: () => Promise.resolve({}) },
                  environment: 'test',
                },
                { ...state, task: taskStop() },
                true,
              );
              return;
            case 'failure':
              await runFailureHandler(
                {
                  ...transitionDeps,
                  ecs: deps.ecs,
                  metrics: api.metrics,
                  prices: { getPrices: () => Promise.resolve({}) },
                  environment: 'test',
                },
                { ...state, error: { Error: 'States.Runtime', Cause: 'x' } },
              );
              return;
            case 'reconciler':
              await runReconciler(transitionDeps, { detail: { name: runId, status: 'FAILED' } });
          }
        };
        const order = repeatFirst ? [...actors, actors[0] as Actor] : actors;
        await Promise.all(
          order.map(async (actor, i) => {
            await delay(delays[i % delays.length] ?? 0);
            await act(actor);
          }),
        );

        const item = await stack.db.getItem(runKey(runId), { consistent: true });
        const stored = runFromItem(item as never);
        // Exactly one terminal status, and it is a real one.
        expect(TERMINAL_RUN_STATUSES).toContain(stored.status);
        // The counter was released exactly once.
        expect(
          (await stack.db.getItem(activeRunsKey(), { consistent: true }))?.['activeRuns'],
        ).toBe(START_ACTIVE - 1);
        // Exactly one completion event went out, and it names the stored status.
        const mine = api.events.events
          .slice(publishedBefore)
          .filter((e) => e.event.runId === runId);
        const completed = mine.filter((e) => e.event.type === 'run.completed');
        expect(completed).toHaveLength(1);
        expect(completed[0]?.event).toMatchObject({ status: stored.status });
        // The fields of the terminal status are the winner's, with nothing from the losers.
        if (stored.status === 'SUCCEEDED') {
          expect(stored.resultManifestS3Key).toBe(set.manifestKey);
          expect(stored.failure).toBeUndefined();
        } else {
          expect(stored.resultManifestS3Key).toBeUndefined();
          expect(stored.runFingerprint).toBeUndefined();
          expect(stored.failure === undefined).toBe(stored.status === 'CANCELLED');
        }
        // Only the finalizer can produce SUCCEEDED.
        if (stored.status === 'SUCCEEDED') expect(actors).toContain('finalizer');
        if (stored.status === 'CANCELLED') {
          expect(stored.cancelRequestedAt).toBeDefined();
        }
      }),
    );
  });
});
