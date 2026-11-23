// @vitest-environment node
import type { Run } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { initialDisplayedState } from './displayed-state';
import { percentFor, processMessage, reduceRunStatus } from './reducer';
import {
  applyEvents,
  encodeEvent,
  makeEvent,
  type RoutedEvent,
} from './testing/run-event-arbitraries';

const RUN = 'run-a';
const fresh = () => initialDisplayedState(RUN, 'prj-a');
const stage = (
  sequence: number,
  from: Parameters<typeof makeEvent<'run.stage'>>[2]['fromStatus'],
  to: Parameters<typeof makeEvent<'run.stage'>>[2]['toStatus'],
): RoutedEvent => ({
  topic: 'events',
  event: makeEvent<'run.stage'>(RUN, sequence, {
    type: 'run.stage',
    fromStatus: from,
    toStatus: to,
  }),
});
const progress = (sequence: number, percent: number): RoutedEvent => ({
  topic: 'events',
  event: makeEvent<'run.progress'>(RUN, sequence, {
    type: 'run.progress',
    status: 'RUNNING',
    progressPercent: percent,
  }),
});
const completed = (sequence: number, status: 'SUCCEEDED' | 'CANCELLED'): RoutedEvent => ({
  topic: 'events',
  event:
    status === 'SUCCEEDED'
      ? makeEvent<'run.completed'>(RUN, sequence, {
          type: 'run.completed',
          status,
          resultManifestS3Key: 'projects/p/r/m.json',
        })
      : makeEvent<'run.completed'>(RUN, sequence, { type: 'run.completed', status }),
});
const storedRun = (status: Run['status']): Run =>
  ({
    runId: RUN,
    projectId: 'prj-a',
    status,
    correlationId: '11111111-2222-4333-8444-555555555555',
  }) as Run;

describe('percentFor (RT-7)', () => {
  it('is a function of the status', () => {
    expect(percentFor(null, 5)).toBeNull();
    expect(percentFor('QUEUED', 5)).toBeNull();
    expect(percentFor('RUNNING', 5)).toBe(5);
    expect(percentFor('RUNNING', null)).toBeNull();
    expect(percentFor('FINALIZING', null)).toBe(100);
    expect(percentFor('SUCCEEDED', null)).toBe(100);
    expect(percentFor('FAILED', 40)).toBeNull();
    expect(percentFor('CANCELLED', 40)).toBeNull();
  });
});

describe('reduceRunStatus examples', () => {
  it('an in-order lifecycle ends SUCCEEDED with 100 percent', () => {
    const { state, results } = applyEvents(fresh(), [
      stage(1_000_000, 'CREATED', 'VALIDATING'),
      stage(2_000_000, 'VALIDATING', 'QUEUED'),
      stage(3_000_000, 'QUEUED', 'PREPARING'),
      stage(4_000_000, 'PREPARING', 'RUNNING'),
      progress(4_000_001, 40),
      stage(5_000_000, 'RUNNING', 'FINALIZING'),
      completed(6_000_001, 'SUCCEEDED'),
    ]);
    expect(results.every((r) => r.outcome === 'APPLIED')).toBe(true);
    expect(results.at(-1)?.completed).toBe(true);
    expect(state.status).toBe('SUCCEEDED');
    expect(state.progressPercent).toBe(100);
  });

  it('a duplicate run.stage is STALE and changes nothing', () => {
    const first = applyEvents(fresh(), [stage(4_000_000, 'PREPARING', 'RUNNING')]);
    const again = applyEvents(first.state, [stage(4_000_000, 'PREPARING', 'RUNNING')]);
    expect(again.results[0]?.outcome).toBe('STALE');
    expect(again.state).toBe(first.state);
  });

  it('a late run.progress after CANCELLED is TERMINAL_IGNORED', () => {
    const { state, results } = applyEvents(fresh(), [
      stage(4_000_000, 'PREPARING', 'RUNNING'),
      completed(6_000_001, 'CANCELLED'),
      progress(6_000_002, 50),
    ]);
    expect(results[2]?.outcome).toBe('TERMINAL_IGNORED');
    expect(state.status).toBe('CANCELLED');
    expect(state.progressPercent).toBeNull();
  });

  it('a lower-rank status never replaces a higher one (3.3)', () => {
    const { state } = applyEvents(fresh(), [
      stage(5_000_000, 'RUNNING', 'FINALIZING'),
      progress(5_000_001, 30),
    ]);
    expect(state.status).toBe('FINALIZING');
    expect(state.progressPercent).toBe(100);
  });

  it('a duplicate warning is DUPLICATE; warnings are still added after a terminal status', () => {
    const w = (sequence: number): RoutedEvent => ({
      topic: 'events',
      event: makeEvent<'run.warning'>(RUN, sequence, {
        type: 'run.warning',
        code: 'W',
        message: 'm',
      }),
    });
    const { state, results } = applyEvents(fresh(), [
      completed(6_000_001, 'CANCELLED'),
      w(4_000_009),
      w(4_000_009),
      w(4_000_003),
    ]);
    expect(results.map((r) => r.outcome)).toEqual(['APPLIED', 'APPLIED', 'DUPLICATE', 'APPLIED']);
    expect(state.warnings.map((x) => x.sequence)).toEqual([4_000_003, 4_000_009]);
  });

  it('afterCompleted with FINALIZING after a SUCCEEDED completion is a conflict and lowers the status (6.6)', () => {
    const done = applyEvents(fresh(), [completed(6_000_001, 'SUCCEEDED')]).state;
    const r = reduceRunStatus(done, {
      kind: 'authoritative',
      run: storedRun('FINALIZING'),
      mode: 'afterCompleted',
    });
    expect(r.conflict).toEqual({ displayed: 'SUCCEEDED', authoritative: 'FINALIZING' });
    expect(r.state.status).toBe('FINALIZING');
    expect(r.outcome).toBe('FOLDED');
  });

  it('resync keeps the higher rank unless the stored run is terminal (4.4, 4.5)', () => {
    const running = applyEvents(fresh(), [stage(4_000_000, 'PREPARING', 'RUNNING')]).state;
    const lower = reduceRunStatus(running, {
      kind: 'authoritative',
      run: storedRun('QUEUED'),
      mode: 'resync',
    });
    expect(lower.state.status).toBe('RUNNING');
    const terminal = reduceRunStatus(running, {
      kind: 'authoritative',
      run: storedRun('FAILED'),
      mode: 'resync',
    });
    expect(terminal.state.status).toBe('FAILED');
    expect(terminal.conflict).toBeNull();
    const conflicting = reduceRunStatus(terminal.state, {
      kind: 'authoritative',
      run: storedRun('SUCCEEDED'),
      mode: 'resync',
    });
    expect(conflicting.conflict).toEqual({ displayed: 'FAILED', authoritative: 'SUCCEEDED' });
  });

  it('keeps the latest telemetry sample only, guarded by its own sequence (3.2, 5.5)', () => {
    const t = (sequence: number, simTimeSeconds: number): RoutedEvent => ({
      topic: 'telemetry',
      event: makeEvent<'run.telemetry'>(RUN, sequence, {
        type: 'run.telemetry',
        sample: { simTimeSeconds, part: 1, partCount: 1, vehicles: [] },
      }),
    });
    const { state, results } = applyEvents(fresh(), [
      t(4_000_005, 10),
      t(4_000_004, 9),
      t(4_000_006, 11),
    ]);
    expect(results.map((r) => r.outcome)).toEqual(['APPLIED', 'STALE', 'APPLIED']);
    expect(state.latestTelemetry?.simTimeSeconds).toBe(11);
    expect(results[0]?.telemetry).not.toBeNull();
    expect(results[1]?.telemetry).toBeNull();
  });

  it('flags the first warning-list truncation once', () => {
    let state = fresh();
    let flagged = 0;
    for (let i = 0; i < 103; i += 1) {
      const r = reduceRunStatus(state, {
        kind: 'event',
        topic: 'events',
        event: makeEvent<'run.warning'>(RUN, 100 + i, {
          type: 'run.warning',
          code: 'W',
          message: 'm',
        }),
        receivedAtMs: 1,
      });
      state = r.state;
      if (r.warningsTruncatedNow) flagged += 1;
    }
    expect(state.warnings).toHaveLength(100);
    expect(state.warnings[0]?.sequence).toBe(103);
    expect(flagged).toBe(1);
  });
});

describe('processMessage', () => {
  it('applies a valid message and returns the input state object unchanged on rejection', () => {
    const s = fresh();
    const bad = processMessage(s, {
      kind: 'events',
      payload: new TextEncoder().encode('not json'),
      receivedAtMs: 1,
    });
    expect(bad.state).toBe(s);
    expect(bad.outcome).toBe('REJECTED');
    expect(bad.rejected?.category).toBe('EVENT_INVALID');
    const ok = processMessage(s, {
      kind: 'events',
      payload: encodeEvent(progress(4_000_001, 10).event),
      receivedAtMs: 5,
    });
    expect(ok.outcome).toBe('APPLIED');
    expect(ok.state.lastEventAt).toBe(5);
  });
});
