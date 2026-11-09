import { RUN_TRANSITIONS, type RunStatus } from '@simtj/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MemoryDb } from '../adapters/memory/db.js';
import { TestClock } from '../adapters/memory/clock.js';
import { activeRunsKey, buildRunItem, runKey } from '../store/items.js';
import {
  CORRELATION_ID,
  RecordingLogger,
  RecordingPublisher,
  runWithStatus,
} from '../../test/fakes.js';
import {
  classifyConditionFailure,
  planTransition,
  transition,
  type TransitionRequest,
} from './transition.js';

interface Case {
  readonly name: string;
  readonly stored: RunStatus;
  readonly request: TransitionRequest;
  readonly expectedPlanOrReason: unknown;
  readonly expectedClassification: string;
}
const fixture = JSON.parse(
  readFileSync(new URL('../../fixtures/transition-cases.json', import.meta.url), 'utf8'),
) as { nowIso: string; cases: Case[] };

describe('transition-cases.json (shared with Python)', () => {
  it('covers every pair of RUN_TRANSITIONS', () => {
    for (const [from, to] of RUN_TRANSITIONS) {
      expect(
        fixture.cases.some((c) => c.request.from === from && c.request.to === to),
        `${from}->${to}`,
      ).toBe(true);
    }
  });

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const planned = planTransition(c.request, fixture.nowIso);
    expect(JSON.parse(JSON.stringify(planned))).toEqual(c.expectedPlanOrReason);
    expect(classifyConditionFailure(c.stored, c.request)).toBe(c.expectedClassification);
  });
});

function setup(status: RunStatus, runId = 'run-t1') {
  const db = new MemoryDb();
  const events = new RecordingPublisher();
  const log = new RecordingLogger();
  const clock = new TestClock();
  return {
    db,
    events,
    log,
    clock,
    deps: { db, clock, events, log },
    seed: async () => {
      await db.putItem(buildRunItem(runWithStatus(runId, status)));
      await db.putItem({ ...activeRunsKey(), activeRuns: 3 });
    },
  };
}
const req = (
  from: RunStatus,
  to: RunStatus,
  set?: TransitionRequest['set'],
  runId = 'run-t1',
): TransitionRequest => ({
  runId,
  from,
  to,
  correlationId: CORRELATION_ID,
  ...(set === undefined ? {} : { set }),
});

describe('transition', () => {
  it('applies a non-terminal transition: sets status and updatedAt, publishes one run.stage', async () => {
    const t = setup('CREATED');
    await t.seed();
    t.clock.advanceMs(5000);
    const out = await transition(t.deps, req('CREATED', 'VALIDATING'));
    expect(out.kind).toBe('APPLIED');
    if (out.kind === 'APPLIED') {
      expect(out.run.status).toBe('VALIDATING');
      expect(out.run.updatedAt).toBe('2026-01-01T00:00:05.000Z');
    }
    expect(t.events.events.map((e) => e.event.type)).toEqual(['run.stage']);
    expect(t.events.events[0]?.projectId).toBe('prj-tijuana');
    expect((await t.db.getItem(activeRunsKey()))?.['activeRuns']).toBe(3);
  });

  it('a terminal transition decrements ACTIVE_RUNS once and publishes run.stage and run.completed', async () => {
    const t = setup('FINALIZING');
    await t.seed();
    const out = await transition(
      t.deps,
      req('FINALIZING', 'SUCCEEDED', {
        resultManifestS3Key: 'projects/prj-tijuana/runs/run-t1/outputs/manifest.json',
        runFingerprint: `sha256:${'b'.repeat(64)}`,
      }),
    );
    expect(out.kind).toBe('APPLIED');
    expect((await t.db.getItem(activeRunsKey()))?.['activeRuns']).toBe(2);
    expect(t.events.events.map((e) => e.event.type)).toEqual(['run.stage', 'run.completed']);
    const completed = t.events.events[1]?.event;
    expect(completed).toMatchObject({
      status: 'SUCCEEDED',
      resultManifestS3Key: 'projects/prj-tijuana/runs/run-t1/outputs/manifest.json',
    });
  });

  it('a repeat of an applied transition writes nothing and publishes nothing', async () => {
    const t = setup('RUNNING');
    await t.seed();
    const failed = req('RUNNING', 'FAILED', {
      failure: {
        category: 'SUMO_ERROR',
        code: 'INTERNAL_ERROR',
        message: 'The simulation failed.',
      },
    });
    expect((await transition(t.deps, failed)).kind).toBe('APPLIED');
    const before = await t.db.getItem(runKey('run-t1'));
    t.clock.advanceMs(1000);
    t.events.events.length = 0;
    const again = await transition(t.deps, failed);
    expect(again.kind).toBe('ALREADY_APPLIED');
    expect(await t.db.getItem(runKey('run-t1'))).toEqual(before);
    expect((await t.db.getItem(activeRunsKey()))?.['activeRuns']).toBe(2);
    expect(t.events.events).toEqual([]);
  });

  it('a rejected transition leaves the item unchanged and logs the closed fields only', async () => {
    const t = setup('RUNNING');
    await t.seed();
    const before = await t.db.getItem(runKey('run-t1'));
    const out = await transition(t.deps, req('QUEUED', 'PREPARING'));
    expect(out).toEqual({ kind: 'REJECTED', stored: 'RUNNING' });
    expect(await t.db.getItem(runKey('run-t1'))).toEqual(before);
    expect(t.events.events).toEqual([]);
    expect(t.log.calls).toEqual([
      {
        level: 'warn',
        event: 'TRANSITION_REJECTED',
        fields: {
          runId: 'run-t1',
          fromStatus: 'QUEUED',
          toStatus: 'PREPARING',
          status: 'RUNNING',
          correlationId: CORRELATION_ID,
        },
      },
    ]);
  });

  it('a pair outside the table is rejected without a write', async () => {
    const t = setup('SUCCEEDED');
    await t.seed();
    const out = await transition(t.deps, req('SUCCEEDED', 'FAILED'));
    expect(out).toEqual({ kind: 'REJECTED', stored: 'SUCCEEDED' });
    expect((await t.db.getItem(activeRunsKey()))?.['activeRuns']).toBe(3);
  });

  it('only one of two competing terminal writers wins and the counter drops once', async () => {
    const t = setup('RUNNING');
    await t.seed();
    const cancel = await transition(t.deps, req('RUNNING', 'CANCELLED'));
    const fail = await transition(
      t.deps,
      req('RUNNING', 'FAILED', {
        failure: {
          category: 'SUMO_ERROR',
          code: 'INTERNAL_ERROR',
          message: 'The simulation failed.',
        },
      }),
    );
    expect(cancel.kind).toBe('APPLIED');
    expect(fail).toEqual({ kind: 'REJECTED', stored: 'CANCELLED' });
    expect((await t.db.getItem(activeRunsKey()))?.['activeRuns']).toBe(2);
  });

  it('stores a failure message sanitized: stack frames, ARNs and paths are removed', async () => {
    const t = setup('RUNNING');
    await t.seed();
    const message = [
      'The simulation failed.',
      'at run (/var/task/index.js:10:5)',
      'arn:aws:ecs:us-west-2:123456789012:task/c/t',
    ].join('\n');
    const out = await transition(
      t.deps,
      req('RUNNING', 'FAILED', {
        failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message },
      }),
    );
    expect(out.kind).toBe('APPLIED');
    if (out.kind === 'APPLIED') expect(out.run.failure?.message).toBe('The simulation failed.');
  });

  it('a field that does not belong to the target is refused and nothing is written', async () => {
    const t = setup('RUNNING');
    await t.seed();
    const out = await transition(
      t.deps,
      req('RUNNING', 'FINALIZING', { runFingerprint: `sha256:${'c'.repeat(64)}` }),
    );
    expect(out).toEqual({ kind: 'REJECTED', stored: 'RUNNING' });
    expect((await t.db.getItem(runKey('run-t1')))?.['status']).toBe('RUNNING');
  });

  it('a missing run is NOT_FOUND', async () => {
    const t = setup('RUNNING');
    await expect(
      transition(t.deps, req('RUNNING', 'FAILED', undefined, 'run-nope')),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('a publish failure is logged and does not undo the transition', async () => {
    const t = setup('CREATED');
    await t.seed();
    t.events.failWith = new Error('broker down s3://secret-bucket');
    const out = await transition(t.deps, req('CREATED', 'VALIDATING'));
    expect(out.kind).toBe('APPLIED');
    expect(t.log.calls[0]).toMatchObject({ event: 'EVENT_PUBLISH_FAILED' });
    expect(JSON.stringify(t.log.calls)).not.toContain('secret-bucket');
  });
});
