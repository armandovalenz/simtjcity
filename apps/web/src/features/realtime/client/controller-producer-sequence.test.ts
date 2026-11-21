// @vitest-environment node
// Regression for the live bug "stuck at RUNNING 100%, replay link only after reload" (realtime-mqtt
// Requirement 21). The events below follow the real producers' sequence scheme (simulation-lifecycle
// A-06): the runner emits RUNNING progress at 4,000,000 + n, the run-finalizer emits `run.stage`
// FINALIZING at 5,000,000, and the terminal writer emits `run.stage` SUCCEEDED at 6,000,000 followed by
// `run.completed` at 6,000,001. The terminal `run.stage` used to fold the status to SUCCEEDED first,
// so `run.completed` was absorbed as TERMINAL_IGNORED and the verification read never ran.
import { describe, expect, it } from 'vitest';
import { makeEvent } from '../model/testing/run-event-arbitraries';
import {
  TEST_PROJECT_ID,
  TEST_RUN_ID,
  createHarness,
  makeRun,
  okRun,
  type Harness,
} from './testing/harness';

const target = { projectId: TEST_PROJECT_ID, runId: TEST_RUN_ID };
const MANIFEST = 'projects/prj-abc/runs/run-abc/result-manifest.json';

const progress = (sequence: number, percent: number) =>
  makeEvent<'run.progress'>(TEST_RUN_ID, sequence, {
    type: 'run.progress',
    status: 'RUNNING',
    progressPercent: percent,
  });
const stage = (
  sequence: number,
  fromStatus: 'RUNNING' | 'FINALIZING',
  toStatus: 'FINALIZING' | 'SUCCEEDED' | 'FAILED',
) => makeEvent<'run.stage'>(TEST_RUN_ID, sequence, { type: 'run.stage', fromStatus, toStatus });

async function started(h: Harness): Promise<void> {
  await h.core.run(target);
  await h.flush();
}

describe('controller with the producers’ real event sequence', () => {
  it('reaches final with a replay outcome after the terminal run.stage and run.completed', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'events', progress(4_000_001, 50));
    h.emit(0, 'events', progress(4_000_002, 100));
    // The stored status is written before the events are published (simulation-lifecycle 4.1).
    h.api.fallback = okRun(makeRun('SUCCEEDED'));
    h.emit(0, 'events', stage(5_000_000, 'RUNNING', 'FINALIZING'));
    h.emit(0, 'events', stage(6_000_000, 'FINALIZING', 'SUCCEEDED'));
    h.emit(
      0,
      'events',
      makeEvent<'run.completed'>(TEST_RUN_ID, 6_000_001, {
        type: 'run.completed',
        status: 'SUCCEEDED',
        resultManifestS3Key: MANIFEST,
      }),
    );
    await h.flush();
    expect(h.snapshots.at(-1)?.displayedState).toMatchObject({
      status: 'SUCCEEDED',
      phase: 'final',
      outcome: { kind: 'replayReady', projectId: TEST_PROJECT_ID },
    });
  });

  it('reaches final from the terminal run.stage alone when run.completed never arrives', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'events', progress(4_000_002, 100));
    h.api.fallback = okRun(makeRun('SUCCEEDED'));
    h.emit(0, 'events', stage(5_000_000, 'RUNNING', 'FINALIZING'));
    h.emit(0, 'events', stage(6_000_000, 'FINALIZING', 'SUCCEEDED'));
    await h.flush();
    expect(h.snapshots.at(-1)?.displayedState).toMatchObject({
      phase: 'final',
      outcome: { kind: 'replayReady' },
    });
  });
});

describe('fallback poll of GET /runs/{runId} (Requirement 21)', () => {
  const reads = (h: Harness): number => h.api.calls.length;

  it('polls after the stale window with a 5 s first delay, doubling to a 30 s cap, and stops at terminal', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'events', progress(4_000_001, 40));
    const base = reads(h);
    // Last event at t0; stale at 30 s; first poll 5 s later.
    await h.advance(34_000);
    expect(reads(h) - base).toBe(0);
    await h.advance(1_000);
    expect(reads(h) - base).toBe(1);
    expect(h.snapshots.at(-1)?.displayedState.stale).toBe(true);
    await h.advance(10_000);
    expect(reads(h) - base).toBe(2);
    await h.advance(20_000);
    expect(reads(h) - base).toBe(3);
    await h.advance(30_000);
    expect(reads(h) - base).toBe(4);
    await h.advance(30_000);
    expect(reads(h) - base).toBe(5);
    h.api.fallback = okRun(makeRun('SUCCEEDED'));
    await h.advance(30_000);
    expect(h.snapshots.at(-1)?.displayedState).toMatchObject({
      status: 'SUCCEEDED',
      phase: 'final',
      outcome: { kind: 'replayReady' },
    });
    const done = reads(h);
    await h.advance(120_000);
    expect(reads(h)).toBe(done);
  });

  it('polls when progress reaches 100 % and the terminal events never arrive', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'events', progress(4_000_009, 100));
    h.api.fallback = okRun(makeRun('FAILED'));
    const base = reads(h);
    await h.advance(5_000);
    expect(reads(h) - base).toBe(1);
    expect(h.snapshots.at(-1)?.displayedState).toMatchObject({
      status: 'FAILED',
      phase: 'final',
      outcome: { kind: 'failed' },
    });
  });

  it('never moves the displayed status backwards on a lagging read, and survives a failed poll', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'events', stage(5_000_000, 'RUNNING', 'FINALIZING'));
    expect(h.snapshots.at(-1)?.displayedState.status).toBe('FINALIZING');
    h.api.script({
      ok: false,
      error: {
        envelope: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'x',
          correlationId: 'c',
          retryable: true,
        },
        status: 503,
        source: 'server',
      },
    } as never);
    h.api.fallback = okRun(makeRun('RUNNING'));
    await h.advance(50_000);
    expect(h.snapshots.at(-1)?.displayedState.status).toBe('FINALIZING');
    expect(
      h.logger.entries.some(
        (e) => (e as { failureCategory?: string }).failureCategory === 'REALTIME_POLL_FAILED',
      ),
    ).toBe(true);
  });

  it('stops polling on shutdown', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'events', progress(4_000_009, 100));
    h.core.shutdown();
    const base = reads(h);
    await h.advance(120_000);
    expect(reads(h)).toBe(base);
  });
});
