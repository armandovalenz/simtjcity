// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { makeEvent } from '../model/testing/run-event-arbitraries';
import { makeRealtimeControllerFactory } from './controller';
import { commandsFor } from './registry';
import { TEST_PROJECT_ID, TEST_RUN_ID, createHarness, failedRead } from './testing/harness';

const progress = (sequence: number) =>
  makeEvent<'run.progress'>(TEST_RUN_ID, sequence, {
    type: 'run.progress',
    status: 'RUNNING',
    progressPercent: 10,
  });

describe('createRealtimeController factory', () => {
  it('host-style start() without a target and start({ projectId, runId }) both start', async () => {
    for (const withTarget of [false, true]) {
      const h = createHarness();
      const handle = makeRealtimeControllerFactory(h.platform)(h.deps);
      await (withTarget
        ? handle.start({ projectId: TEST_PROJECT_ID, runId: TEST_RUN_ID })
        : handle.start());
      await h.flush();
      expect(h.transport.connects).toHaveLength(1);
      expect(h.bus.get('realtime.runState')?.runId).toBe(TEST_RUN_ID);
      handle.stop();
    }
  });

  it('returns only { start, stop } and renders nothing', () => {
    const h = createHarness();
    const handle = makeRealtimeControllerFactory(h.platform)(h.deps);
    expect(Object.keys(handle).sort()).toEqual(['start', 'stop']);
    expect(typeof handle.start).toBe('function');
  });

  it('index.tsx exports createRealtimeController and the default component', async () => {
    const mod = await import('../index');
    expect(typeof mod.createRealtimeController).toBe('function');
    expect(typeof mod.default).toBe('function');
  });

  it('a Player token starts no read and no connection', async () => {
    const h = createHarness({ role: 'simtj-player' });
    const handle = makeRealtimeControllerFactory(h.platform)(h.deps);
    await handle.start();
    await h.flush();
    expect(h.api.calls).toHaveLength(0);
    expect(h.transport.connects).toHaveLength(0);
    expect(h.bus.get('realtime.runState')).toBeNull();
  });

  it('start for the same run is a no-op; another run stops the first; stop is idempotent', async () => {
    const h = createHarness();
    const handle = makeRealtimeControllerFactory(h.platform)(h.deps);
    await handle.start();
    await h.flush();
    await handle.start({ projectId: TEST_PROJECT_ID, runId: TEST_RUN_ID });
    await h.flush();
    expect(h.transport.connects).toHaveLength(1);
    expect(commandsFor(TEST_RUN_ID)).toBeDefined();

    await handle.start({ projectId: TEST_PROJECT_ID, runId: 'run-other' });
    await h.flush();
    expect(h.transport.connections[0]?.ended).toBe(1);
    expect(h.transport.connects).toHaveLength(2);
    expect(h.transport.connects[1]?.url).toContain('runId=run-other');
    expect(commandsFor(TEST_RUN_ID)).toBeUndefined();

    handle.stop();
    handle.stop();
    expect(h.transport.connections[1]?.ended).toBe(1);
    expect(commandsFor('run-other')).toBeUndefined();
    expect(h.bus.get('realtime.runState')).toBeNull();
  });

  it('keeps one connection across a route change and delivers telemetry on the bus', async () => {
    const h = createHarness();
    const handle = makeRealtimeControllerFactory(h.platform)(h.deps);
    await handle.start();
    await h.flush();
    // The host calls start again for the same run when only the route changes.
    await handle.start();
    expect(h.transport.connects).toHaveLength(1);
    const got: unknown[] = [];
    h.bus.on('realtime.telemetrySample', (p) => got.push(p));
    h.emit(0, 'events', progress(4_000_001));
    h.emit(
      0,
      'telemetry',
      makeEvent<'run.telemetry'>(TEST_RUN_ID, 4_000_002, {
        type: 'run.telemetry',
        sample: { simTimeSeconds: 9, part: 1, partCount: 1, vehicles: [] },
      }),
    );
    expect(got).toHaveLength(1);
    expect(h.labels.at(-1)).toBe('LIVE');
    handle.stop();
    expect(h.labels.at(-1)).toBeNull();
  });

  it('catches an exception in start, logs REALTIME_START_FAILED and ends stopped', async () => {
    const h = createHarness({
      getAccessToken: () => Promise.reject(new Error('boom with secret-token')),
    });
    const handle = makeRealtimeControllerFactory(h.platform)(h.deps);
    await expect(handle.start()).resolves.toBeUndefined();
    const entry = h.logger.entries.find((e) => e.failureCategory === 'REALTIME_START_FAILED');
    expect(entry).toBeDefined();
    expect(JSON.stringify(h.logger.entries)).not.toContain('secret-token');
    expect(commandsFor(TEST_RUN_ID)).toBeUndefined();
    expect(() => {
      handle.stop();
    }).not.toThrow();
  });

  it('the panel commands reach the running controller: Try again re-reads after a failed load', async () => {
    const h = createHarness({ initial: failedRead('SERVICE_UNAVAILABLE') });
    const handle = makeRealtimeControllerFactory(h.platform)(h.deps);
    await handle.start();
    await h.flush();
    expect(h.bus.get('realtime.runState')?.displayedState.phase).toBe('loadFailed');
    h.api.fallback = (await import('./testing/harness')).okRun(
      (await import('./testing/harness')).makeRun('RUNNING'),
    );
    commandsFor(TEST_RUN_ID)?.retryLoad();
    await h.flush();
    expect(h.bus.get('realtime.runState')?.displayedState.phase).toBe('live');
    handle.stop();
  });
});
