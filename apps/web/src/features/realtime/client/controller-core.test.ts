// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { makeEvent } from '../model/testing/run-event-arbitraries';
import {
  TEST_PROJECT_ID,
  TEST_RUN_ID,
  createHarness,
  failedRead,
  makeAccessToken,
  makeRun,
  okRun,
  type Harness,
} from './testing/harness';

const target = { projectId: TEST_PROJECT_ID, runId: TEST_RUN_ID };
const progress = (sequence: number, percent: number) =>
  makeEvent<'run.progress'>(TEST_RUN_ID, sequence, {
    type: 'run.progress',
    status: 'RUNNING',
    progressPercent: percent,
  });

async function started(h: Harness): Promise<void> {
  await h.core.run(target);
  await h.flush();
}
const last = (h: Harness) => h.snapshots.at(-1);

describe('controller core', () => {
  it('connects after the initial read, resyncs, and shows RUNNING without claiming LIVE before an event', async () => {
    const h = createHarness();
    await started(h);
    expect(h.api.calls.map((c) => c.path)).toEqual(['/runs/{runId}', '/runs/{runId}']);
    expect(h.transport.connects).toHaveLength(1);
    expect(h.transport.connections[0]?.subscribed).toEqual([[h.topics.events, h.topics.telemetry]]);
    expect(last(h)?.displayedState).toMatchObject({ status: 'RUNNING', phase: 'live' });
    expect(last(h)?.connection).toEqual({ kind: 'connected' });
    expect(h.labels).toEqual([]);
  });

  it('claims LIVE only after an authorized event is applied, and clears it after 30 s of silence', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'events', progress(4_000_001, 20));
    expect(h.labels).toEqual(['LIVE']);
    expect(last(h)?.displayedState.progressPercent).toBe(20);
    await h.advance(29_000);
    expect(h.labels).toEqual(['LIVE']);
    await h.advance(1_000);
    expect(h.labels).toEqual(['LIVE', null]);
    expect(last(h)?.displayedState.stale).toBe(true);
  });

  it('a rejected message neither changes the snapshot nor sets LIVE, and logs only a category and ids', async () => {
    const h = createHarness();
    await started(h);
    const before = h.snapshots.length;
    h.transport.connections[0]?.emit(h.topics.events, 'not json at all');
    expect(h.snapshots).toHaveLength(before);
    expect(h.labels).toEqual([]);
    const entry = h.logger.entries.find((e) => e.failureCategory === 'EVENT_INVALID');
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toContain('not json');
  });

  it('delivers applied telemetry on the bus', async () => {
    const h = createHarness();
    await started(h);
    const got: unknown[] = [];
    h.bus.on('realtime.telemetrySample', (p) => got.push(p));
    h.emit(
      0,
      'telemetry',
      makeEvent<'run.telemetry'>(TEST_RUN_ID, 4_000_002, {
        type: 'run.telemetry',
        sample: { simTimeSeconds: 3, part: 1, partCount: 1, vehicles: [] },
      }),
    );
    expect(got).toEqual([
      { runId: TEST_RUN_ID, simTimeSeconds: 3, part: 1, partCount: 1, vehicles: [] },
    ]);
  });

  it('a live-access denial makes no read, no connection and no snapshot', async () => {
    const h = createHarness({ role: 'simtj-player' });
    await h.core.run(target);
    await h.flush();
    expect(h.api.calls).toHaveLength(0);
    expect(h.transport.connects).toHaveLength(0);
    expect(h.snapshots).toHaveLength(0);
    expect(h.labels).toEqual([]);
    expect(h.bus.get('realtime.runState')).toBeNull();
  });

  it('a token with two groups is treated as no role and denied', async () => {
    const h = createHarness({
      getAccessToken: () =>
        Promise.resolve(
          makeAccessToken({ groups: ['simtj-admin', 'simtj-player'], exp: 9_999_999_999 }),
        ),
    });
    await h.core.run(target);
    expect(h.api.calls).toHaveLength(0);
    expect(h.transport.connects).toHaveLength(0);
  });

  it('a terminal stored status goes straight to final with no connection', async () => {
    const h = createHarness({ initial: okRun(makeRun('CANCELLED')) });
    await started(h);
    expect(h.transport.connects).toHaveLength(0);
    expect(last(h)?.displayedState).toMatchObject({
      phase: 'final',
      outcome: { kind: 'cancelled' },
    });
    expect(h.labels).toEqual([]);
  });

  it('a failed initial read shows the error and Try again re-reads', async () => {
    const h = createHarness({ initial: failedRead('SERVICE_UNAVAILABLE') });
    await started(h);
    expect(last(h)?.displayedState.phase).toBe('loadFailed');
    expect(last(h)?.displayedState.error).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
    });
    expect(h.transport.connects).toHaveLength(0);
    h.api.fallback = okRun(makeRun('RUNNING'));
    h.core.retryLoad();
    await h.flush();
    expect(last(h)?.displayedState.phase).toBe('live');
    expect(h.transport.connects).toHaveLength(1);
  });

  describe('reconnection', () => {
    it('after a drop, a failed attempt 1 and a connect at attempt 2 resyncs the RUNNING status', async () => {
      const h = createHarness();
      await started(h);
      h.emit(0, 'events', progress(4_000_001, 20));
      h.transport.script(new Error('refused'));
      h.transport.connections[0]?.drop();
      expect(h.labels).toEqual(['LIVE', null]);
      expect(last(h)?.connection).toEqual({ kind: 'reconnecting', attempt: 1 });
      expect(last(h)?.displayedState.status).toBe('RUNNING');
      await h.advance(499);
      expect(h.transport.connects).toHaveLength(1);
      await h.advance(1);
      expect(h.transport.connects).toHaveLength(2);
      expect(last(h)?.connection).toEqual({ kind: 'reconnecting', attempt: 2 });
      await h.advance(1_000);
      expect(h.transport.connects).toHaveLength(3);
      expect(last(h)?.connection).toEqual({ kind: 'connected' });
      expect(last(h)?.displayedState.phase).toBe('live');
      expect(h.api.calls).toHaveLength(3); // initial read + one resync per successful connect
      // Not live again until an event arrives on the new connection.
      expect(h.labels).toEqual(['LIVE', null]);
      h.emit(1, 'events', progress(4_000_009, 30));
      expect(h.labels).toEqual(['LIVE', null, 'LIVE']);
    });

    it('a resync GET failure withholds progress, ends the connection and counts as a failed attempt', async () => {
      const h = createHarness();
      h.api.script(okRun(makeRun('RUNNING')), failedRead('SERVICE_UNAVAILABLE'));
      await started(h);
      expect(h.transport.connections[0]?.ended).toBe(1);
      expect(last(h)?.displayedState.phase).toBe('connecting');
      expect(last(h)?.displayedState.error?.code).toBe('SERVICE_UNAVAILABLE');
      expect(last(h)?.connection).toEqual({ kind: 'reconnecting', attempt: 1 });
      expect(h.labels).toEqual([]);
    });

    it('applies messages received before the resync GET resolves, after the fold', async () => {
      const h = createHarness();
      let release: () => void = () => undefined;
      h.api.script(
        okRun(makeRun('RUNNING')),
        () =>
          new Promise((resolve) => {
            release = () => {
              resolve(okRun(makeRun('RUNNING')));
            };
          }),
      );
      await h.core.run(target);
      await h.flush();
      h.emit(0, 'events', progress(4_000_005, 55));
      expect(last(h)?.displayedState.progressPercent).toBeNull(); // withheld
      expect(h.labels).toEqual([]);
      release();
      await h.flush();
      expect(last(h)?.displayedState.progressPercent).toBe(55);
      expect(h.labels).toEqual(['LIVE']);
    });

    it('ten failed attempts end in offline, and Reconnect starts a new cycle', async () => {
      const h = createHarness({ random: () => 0.999 });
      await started(h);
      h.transport.script(...Array.from({ length: 10 }, () => new Error('refused')));
      h.transport.connections[0]?.drop();
      await h.advance(30_000 * 12, 30_000);
      expect(h.transport.connects).toHaveLength(11);
      expect(last(h)?.connection).toEqual({ kind: 'offline' });
      h.core.reconnect();
      await h.flush();
      expect(last(h)?.connection).toEqual({ kind: 'reconnecting', attempt: 1 });
      await h.advance(2_000);
      expect(last(h)?.connection).toEqual({ kind: 'connected' });
    });

    it('NOT_FOUND on resync stops the policy and closes the connection', async () => {
      const h = createHarness();
      h.api.script(okRun(makeRun('RUNNING')), failedRead('NOT_FOUND', 404, false));
      await started(h);
      expect(h.transport.connections[0]?.ended).toBe(1);
      expect(last(h)?.connection).toEqual({ kind: 'offline' });
      await h.advance(60_000);
      expect(h.transport.connects).toHaveLength(1);
    });

    it('a refused subscription counts as a failed attempt', async () => {
      const h = createHarness();
      h.transport.failSubscribe = true;
      await started(h);
      expect(last(h)?.connection).toEqual({ kind: 'reconnecting', attempt: 1 });
      expect(h.transport.connections[0]?.ended).toBe(1);
    });
  });

  describe('run.completed', () => {
    it('SUCCEEDED read emits one replayReady, unsubscribes and ends the connection, with final snapshot', async () => {
      const h = createHarness();
      await started(h);
      const ready: unknown[] = [];
      h.bus.on('realtime.replayReady', (p) => ready.push(p));
      h.api.script(okRun(makeRun('SUCCEEDED')));
      h.emit(
        0,
        'events',
        makeEvent<'run.completed'>(TEST_RUN_ID, 6_000_001, {
          type: 'run.completed',
          status: 'SUCCEEDED',
          resultManifestS3Key: 'projects/p/r/m.json',
        }),
      );
      expect(h.labels).toEqual([]); // a terminal status is never LIVE
      await h.flush();
      expect(ready).toHaveLength(1);
      expect(ready[0]).toMatchObject({ runId: TEST_RUN_ID, projectId: TEST_PROJECT_ID });
      expect(h.transport.connections[0]?.ended).toBe(1);
      expect(last(h)?.displayedState).toMatchObject({
        phase: 'final',
        outcome: { kind: 'replayReady', projectId: TEST_PROJECT_ID },
      });
      expect(JSON.stringify(last(h))).not.toContain('result-manifest');
      expect(h.labels.at(-1) ?? null).toBeNull();
    });

    it('FAILED and CANCELLED emit no replayReady', async () => {
      for (const status of ['FAILED', 'CANCELLED'] as const) {
        const h = createHarness();
        await started(h);
        const ready: unknown[] = [];
        h.bus.on('realtime.replayReady', (p) => ready.push(p));
        h.api.script(okRun(makeRun(status)));
        h.emit(
          0,
          'events',
          status === 'FAILED'
            ? makeEvent<'run.completed'>(TEST_RUN_ID, 6_000_001, {
                type: 'run.completed',
                status,
                failureCategory: 'SUMO_ERROR',
              })
            : makeEvent<'run.completed'>(TEST_RUN_ID, 6_000_001, { type: 'run.completed', status }),
        );
        await h.flush();
        expect(ready).toHaveLength(0);
        expect(last(h)?.displayedState.phase).toBe('final');
        expect(last(h)?.displayedState.outcome?.kind).toBe(
          status === 'FAILED' ? 'failed' : 'cancelled',
        );
      }
    });

    it('a stored status that is not terminal is re-read at 2, 4 and 8 s, then polled with backoff until terminal', async () => {
      const h = createHarness();
      await started(h);
      const before = h.api.calls.length;
      h.api.fallback = okRun(makeRun('FINALIZING'));
      h.emit(
        0,
        'events',
        makeEvent<'run.completed'>(TEST_RUN_ID, 6_000_001, {
          type: 'run.completed',
          status: 'SUCCEEDED',
          resultManifestS3Key: 'projects/p/r/m.json',
        }),
      );
      await h.flush();
      expect(h.api.calls.length - before).toBe(1);
      expect(last(h)?.displayedState.status).toBe('FINALIZING');
      expect(h.logger.entries.some((e) => e.failureCategory === 'REALTIME_STATE_CONFLICT')).toBe(
        true,
      );
      await h.advance(2_000);
      expect(h.api.calls.length - before).toBe(2);
      await h.advance(4_000);
      expect(h.api.calls.length - before).toBe(3);
      await h.advance(8_000);
      expect(h.api.calls.length - before).toBe(4);
      // Fallback poll after the re-reads: 5 s, 10 s, 20 s (t = 19, 29, 49 s).
      await h.advance(60_000);
      expect(h.api.calls.length - before).toBe(7);
      expect(h.transport.connections[0]?.ended).toBe(0);
      h.api.fallback = okRun(makeRun('SUCCEEDED'));
      await h.advance(30_000);
      expect(last(h)?.displayedState).toMatchObject({ phase: 'final', status: 'SUCCEEDED' });
      expect(h.transport.connections[0]?.ended).toBe(1);
    });
  });

  describe('token refresh (make before break)', () => {
    it('opens a second connection with the new token at exp − 240 s, then ends the first, with no reconnecting snapshot', async () => {
      const h = createHarness();
      await started(h);
      const newExp = h.expNow() + 3_600;
      const newToken = makeAccessToken({ exp: newExp, nonce: 'second' });
      h.setToken(newToken);
      // Stay quiet until 10 s before the refresh, then deliver an event so the run is LIVE.
      await h.advance((3_600 - 240 - 10) * 1_000, 60_000);
      expect(h.transport.connects).toHaveLength(1);
      h.emit(0, 'events', progress(4_000_001, 20));
      expect(h.labels.at(-1)).toBe('LIVE');
      const labelsBefore = h.labels.length;
      const snapshotsBefore = h.snapshots.length;
      await h.advance(11_000, 1_000);
      expect(h.transport.connects).toHaveLength(2);
      expect(h.transport.connects[1]?.clientId).not.toBe(h.transport.connects[0]?.clientId);
      expect(h.transport.connects[1]?.url).toContain(`token=${encodeURIComponent(newToken)}`);
      expect(h.transport.connections[0]?.ended).toBe(1);
      expect(h.transport.connections[1]?.ended).toBe(0);
      expect(h.api.calls.length).toBeGreaterThanOrEqual(3); // load, first resync, refresh resync
      expect(
        h.snapshots.slice(snapshotsBefore).some((s) => s.connection?.kind !== 'connected'),
      ).toBe(false);
      expect(h.labels).toHaveLength(labelsBefore); // LIVE did not change during the planned refresh
      // The old connection is closed: its late message is ignored. The new one applies it once.
      h.emit(0, 'events', progress(4_000_002, 30));
      expect(last(h)?.displayedState.lastEventsSequence).toBe(4_000_001);
      h.emit(1, 'events', progress(4_000_002, 30));
      h.emit(1, 'events', progress(4_000_002, 30));
      expect(last(h)?.displayedState.lastEventsSequence).toBe(4_000_002);
      expect(last(h)?.displayedState.progressPercent).toBe(30);
    });

    it('a refresh that returns the same expiry retries after 30 s without opening a connection', async () => {
      const h = createHarness();
      await started(h);
      await h.advance((3_600 - 240) * 1_000 + 5_000, 60_000);
      expect(h.transport.connects).toHaveLength(1);
      expect(h.tokenCalls()).toBeGreaterThanOrEqual(3);
    });

    it('a dropped connection reconnects with the current token', async () => {
      const h = createHarness();
      await started(h);
      const fresh = makeAccessToken({ exp: h.expNow() + 100, nonce: 'fresh' });
      h.setToken(fresh);
      h.transport.connections[0]?.drop();
      await h.advance(600);
      expect(h.transport.connects).toHaveLength(2);
      expect(h.transport.connects[1]?.url).toContain(encodeURIComponent(fresh));
    });
  });

  describe('session and shutdown', () => {
    it('NO_SESSION from getAccessToken during a reconnect shuts the controller down', async () => {
      let sessionEnded = false;
      const h = createHarness({
        getAccessToken: () =>
          sessionEnded
            ? Promise.reject(new Error('NO_SESSION'))
            : Promise.resolve(makeAccessToken({ exp: 4_000_000_000 })),
      });
      await started(h);
      h.emit(0, 'events', progress(4_000_001, 20));
      sessionEnded = true;
      h.transport.connections[0]?.drop();
      await h.advance(1_000);
      expect(h.transport.connects).toHaveLength(1);
      expect(h.labels.at(-1)).toBeNull();
      expect(h.bus.get('realtime.runState')).toBeNull();
    });

    it('shutdown clears LIVE, ends connections, cancels timers, writes null once and ignores late work', async () => {
      const h = createHarness();
      await started(h);
      h.emit(0, 'events', progress(4_000_001, 20));
      expect(h.labels).toEqual(['LIVE']);
      h.core.shutdown();
      expect(h.labels).toEqual(['LIVE', null]);
      expect(h.transport.connections[0]?.ended).toBe(1);
      expect(h.clock.pendingTimers()).toBe(0);
      expect(h.bus.get('realtime.runState')).toBeNull();
      const count = h.snapshots.length;
      h.emit(0, 'events', progress(4_000_002, 40));
      await h.advance(120_000, 10_000);
      expect(h.snapshots).toHaveLength(count);
      h.core.shutdown();
      expect(h.labels).toEqual(['LIVE', null]);
    });

    it('a late read after shutdown is discarded', async () => {
      const h = createHarness();
      let release: () => void = () => undefined;
      h.api.script(
        () =>
          new Promise((resolve) => {
            release = () => {
              resolve(okRun(makeRun('RUNNING')));
            };
          }),
      );
      const p = h.core.run(target);
      await h.flush();
      h.core.shutdown();
      release();
      await p;
      await h.flush();
      expect(h.transport.connects).toHaveLength(0);
      expect(h.bus.get('realtime.runState')).toBeNull();
    });
  });

  it('never puts the token, URL or client ID in the logger or on the bus', async () => {
    const h = createHarness();
    await started(h);
    h.transport.script(new Error('wss://secret-host/mqtt?token=SHOULD-NOT-LEAK'));
    h.transport.connections[0]?.drop();
    await h.advance(600);
    const url = h.transport.connects[0]?.url ?? '';
    const token = decodeURIComponent(url.slice(url.indexOf('token=') + 6));
    const clientId = h.transport.connects[0]?.clientId ?? '';
    const haystack = JSON.stringify([
      h.logger.entries,
      h.snapshots,
      h.bus.get('realtime.runState'),
    ]);
    for (const secret of [token, url, clientId, 'SHOULD-NOT-LEAK'])
      expect(haystack).not.toContain(secret);
    expect(token.length).toBeGreaterThan(20);
  });
});

describe('telemetry parts through the controller (ADR-013)', () => {
  const part = (seq: number, simTimeSeconds: number, p: number, partCount: number, ids: string[]) =>
    makeEvent<'run.telemetry'>(TEST_RUN_ID, seq, {
      type: 'run.telemetry',
      sample: {
        simTimeSeconds,
        part: p,
        partCount,
        vehicles: ids.map((vehicleId) => ({
          vehicleId,
          position: [-117, 32] as [number, number],
          speedMps: 1,
          headingDeg: 0,
        })),
      },
    });
  it('publishes one assembled sample once every part has arrived, in any order', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'telemetry', part(4_000_011, 5, 2, 2, ['b']));
    expect(h.bus.get('realtime.runState')?.displayedState.latestTelemetry).toBeNull();
    h.emit(0, 'telemetry', part(4_000_010, 5, 1, 2, ['a']));
    const sample = h.bus.get('realtime.runState')?.displayedState.latestTelemetry;
    expect(sample?.vehicles.map((v) => v.vehicleId)).toEqual(['a', 'b']);
    expect(sample?.part).toBe(2);
    expect(sample?.partCount).toBe(2);
  });
  it('publishes the partial sample and logs it when the next sample starts early', async () => {
    const h = createHarness();
    await started(h);
    h.emit(0, 'telemetry', part(4_000_010, 5, 1, 2, ['a']));
    h.emit(0, 'telemetry', part(4_000_012, 7, 1, 2, ['c']));
    const d = h.bus.get('realtime.runState')?.displayedState;
    expect(d?.latestTelemetry?.simTimeSeconds).toBe(5);
    expect(d?.latestTelemetry?.part).toBe(1);
    expect(d?.latestTelemetry?.partCount).toBe(2);
    expect(h.logger.entries.some((e) => e.failureCategory === 'TELEMETRY_PARTIAL_SAMPLE')).toBe(
      true,
    );
  });
});
