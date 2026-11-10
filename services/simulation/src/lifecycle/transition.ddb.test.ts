// Environment-dependent: DynamoDB Local (`pnpm --filter @simtj/simulation test:ddb`).
import {
  RUN_STATUSES,
  RUN_TRANSITIONS,
  isAllowedTransition,
  type RunStatus,
} from '@simtj/contracts';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestClock } from '../adapters/memory/clock.js';
import { activeRunsKey, buildRunItem, runKey } from '../store/items.js';
import { createStack, type LocalStack } from '../../test/local/tables.js';
import {
  CORRELATION_ID,
  RecordingLogger,
  RecordingPublisher,
  createdRun,
} from '../../test/fakes.js';
import { isTerminalStatus, transition, type TransitionRequest } from './transition.js';

let stack: LocalStack;
beforeAll(async () => {
  stack = await createStack();
});
afterAll(async () => {
  await stack.destroy();
});

const START_COUNTER = 1000;
let runCounter = 0;

/** Independent model of which `set` fields belong to a target (RF-07). */
function fieldsAllowed(to: RunStatus, names: readonly string[]): boolean {
  const allowed = new Set(['executionArn', 'ecsTaskArn']);
  if (to === 'SUCCEEDED') ['resultManifestS3Key', 'runFingerprint'].forEach((n) => allowed.add(n));
  if (to === 'FAILED') allowed.add('failure');
  if (isTerminalStatus(to)) allowed.add('measurements');
  return names.every((n) => allowed.has(n));
}

const SET_VALUES = {
  executionArn: 'arn:aws:states:us-west-2:123456789012:execution:run:x',
  runFingerprint: `sha256:${'d'.repeat(64)}`,
  measurements: { wallClockSeconds: 4, queueSeconds: 1, costIsEstimate: true as const },
};

interface Intent {
  readonly follow: boolean;
  readonly pick: number;
  readonly from: RunStatus;
  readonly to: RunStatus;
  readonly stray: 'none' | 'failure' | 'runFingerprint' | 'executionArn' | 'measurements';
}

const intent = fc.record({
  follow: fc.boolean(),
  pick: fc.nat(100),
  from: fc.constantFrom(...RUN_STATUSES),
  to: fc.constantFrom(...RUN_STATUSES),
  stray: fc.constantFrom('none', 'failure', 'runFingerprint', 'executionArn', 'measurements'),
}) as fc.Arbitrary<Intent>;

function toRequest(runId: string, stored: RunStatus, i: Intent): TransitionRequest {
  let from = i.from;
  let to = i.to;
  if (i.follow) {
    const next = RUN_TRANSITIONS.filter(([f]) => f === stored);
    const choice = next[i.pick % Math.max(next.length, 1)];
    if (choice !== undefined) [from, to] = choice;
  }
  const set: Record<string, unknown> = {};
  if (to === 'SUCCEEDED') {
    set['resultManifestS3Key'] = `projects/prj-tijuana/runs/${runId}/outputs/manifest.json`;
    set['runFingerprint'] = SET_VALUES.runFingerprint;
  }
  if (to === 'FAILED') {
    set['failure'] = {
      category: 'SUMO_ERROR',
      code: 'INTERNAL_ERROR',
      message: 'The simulation failed.',
    };
  }
  if (i.stray === 'failure') {
    set['failure'] = {
      category: 'SUMO_ERROR',
      code: 'INTERNAL_ERROR',
      message: 'The simulation failed.',
    };
  } else if (i.stray !== 'none') {
    set[i.stray] = SET_VALUES[i.stray];
  }
  return { runId, from, to, correlationId: CORRELATION_ID, set };
}

describe('Feature: simulation-lifecycle', () => {
  it('property 7: Transition sequences stay on the contract table (Validates: Requirements 4.1, 4.3, 8.1, 8.2, 8.3, 8.4, 8.5)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(intent, { minLength: 1, maxLength: 12 }), async (intents) => {
        const runId = `run-p7-${String(runCounter++)}`;
        const clock = new TestClock();
        const events = new RecordingPublisher();
        const log = new RecordingLogger();
        const deps = { db: stack.db, clock, events, log };
        await stack.db.putItem(buildRunItem(createdRun(runId)));
        await stack.db.putItem({ ...activeRunsKey(), activeRuns: START_COUNTER });

        let model: RunStatus = 'CREATED';
        const history: RunStatus[] = ['CREATED'];
        let decrements = 0;
        for (const i of intents) {
          const req = toRequest(runId, model, i);
          const before = await stack.db.getItem(runKey(runId), { consistent: true });
          const eventsBefore = events.events.length;
          clock.advanceMs(1000);
          const planOk =
            isAllowedTransition(req.from, req.to) &&
            fieldsAllowed(req.to, Object.keys(req.set ?? {}));
          const expected =
            planOk && model === req.from
              ? 'APPLIED'
              : model === req.to
                ? 'ALREADY_APPLIED'
                : 'REJECTED';

          const out = await transition(deps, req);
          expect(out.kind).toBe(expected);
          const after = await stack.db.getItem(runKey(runId), { consistent: true });
          if (out.kind === 'APPLIED') {
            model = req.to;
            history.push(model);
            if (isTerminalStatus(model)) decrements += 1;
            expect(after?.['status']).toBe(req.to);
            expect(after?.['updatedAt']).toBe(clock.nowIso());
            expect(events.events.length - eventsBefore).toBe(isTerminalStatus(req.to) ? 2 : 1);
          } else {
            // ALREADY_APPLIED and REJECTED: no write, no event.
            expect(after).toEqual(before);
            expect(events.events.length).toBe(eventsBefore);
            if (out.kind === 'REJECTED') expect(out.stored).toBe(model);
          }
        }
        // The status history is a path in RUN_TRANSITIONS with at most one terminal status.
        for (let k = 1; k < history.length; k++) {
          expect(isAllowedTransition(history[k - 1] as RunStatus, history[k] as RunStatus)).toBe(
            true,
          );
        }
        expect(history.filter(isTerminalStatus).length).toBeLessThanOrEqual(1);
        expect(
          (await stack.db.getItem(activeRunsKey(), { consistent: true }))?.['activeRuns'],
        ).toBe(START_COUNTER - decrements);
      }),
    );
  });
});
