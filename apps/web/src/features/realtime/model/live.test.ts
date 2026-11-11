// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createFakeClock } from '../client/testing/fake-clock';
import { LIVE_STALE_WINDOW_MS, LiveLabelTracker, deriveLive, type LiveInputs } from './live';

const connected: LiveInputs['connection'] = { kind: 'connected' };

describe('deriveLive', () => {
  it('is live for 29,999 ms after the last event and not at 30,000 ms', () => {
    const i: LiveInputs = { connection: connected, status: 'RUNNING', lastEventAt: 1_000 };
    expect(deriveLive(i, 1_000 + 29_999)).toEqual({
      live: true,
      stale: false,
      nextChangeAtMs: 31_000,
    });
    expect(deriveLive(i, 1_000 + 30_000)).toEqual({
      live: false,
      stale: true,
      nextChangeAtMs: null,
    });
  });

  it('is never live without a connection, without an applied event, or for a terminal status', () => {
    const base: LiveInputs = { connection: connected, status: 'RUNNING', lastEventAt: 1_000 };
    expect(deriveLive({ ...base, connection: null }, 1_001).live).toBe(false);
    expect(
      deriveLive({ ...base, connection: { kind: 'reconnecting', attempt: 1 } }, 1_001).live,
    ).toBe(false);
    expect(deriveLive({ ...base, connection: { kind: 'offline' } }, 1_001).live).toBe(false);
    expect(deriveLive({ ...base, lastEventAt: null }, 1_001).live).toBe(false);
    expect(deriveLive({ ...base, status: 'SUCCEEDED' }, 1_001)).toEqual({
      live: false,
      stale: false,
      nextChangeAtMs: null,
    });
    expect(deriveLive({ ...base, status: null }, 1_001).live).toBe(false);
  });

  it('measures staleness from the connect time when no event has arrived yet', () => {
    const i: LiveInputs = {
      connection: connected,
      status: 'QUEUED',
      lastEventAt: null,
      connectedAt: 5_000,
    };
    expect(deriveLive(i, 5_000 + 10_000)).toEqual({
      live: false,
      stale: false,
      nextChangeAtMs: 35_000,
    });
    expect(deriveLive(i, 35_000).stale).toBe(true);
  });
});

describe('LiveLabelTracker', () => {
  function setup() {
    const clock = createFakeClock(0);
    const labels: Array<'LIVE' | null> = [];
    const tracker = new LiveLabelTracker({
      clock,
      setTimer: (atMs, fn) => clock.setTimer(atMs, fn),
      setLabel: (v) => labels.push(v),
    });
    return { clock, labels, tracker };
  }

  it('sets the label at once and clears it at exactly 30,000 ms after the last event', () => {
    const { clock, labels, tracker } = setup();
    const inputs: LiveInputs = { connection: connected, status: 'RUNNING', lastEventAt: 0 };
    tracker.update(inputs);
    expect(labels).toEqual(['LIVE']);
    clock.advance(29_999);
    expect(labels).toEqual(['LIVE']);
    clock.advance(1);
    expect(labels).toEqual(['LIVE', null]);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('calls setLabel only on change', () => {
    const { labels, tracker } = setup();
    const inputs: LiveInputs = { connection: connected, status: 'RUNNING', lastEventAt: 0 };
    tracker.update(inputs);
    tracker.update(inputs);
    tracker.update({ ...inputs, lastEventAt: 5 });
    expect(labels).toEqual(['LIVE']);
  });

  it('a terminal event clears the label in the same call', () => {
    const { labels, tracker } = setup();
    tracker.update({ connection: connected, status: 'RUNNING', lastEventAt: 0 });
    tracker.update({ connection: connected, status: 'SUCCEEDED', lastEventAt: 1 });
    expect(labels).toEqual(['LIVE', null]);
  });

  it('a lost connection clears the label in the same call', () => {
    const { labels, tracker } = setup();
    tracker.update({ connection: connected, status: 'RUNNING', lastEventAt: 0 });
    tracker.update({
      connection: { kind: 'reconnecting', attempt: 1 },
      status: 'RUNNING',
      lastEventAt: 0,
    });
    expect(labels).toEqual(['LIVE', null]);
  });

  it('dispose clears the label and the timer, and later updates do nothing', () => {
    const { clock, labels, tracker } = setup();
    tracker.update({ connection: connected, status: 'RUNNING', lastEventAt: 0 });
    tracker.dispose();
    expect(labels).toEqual(['LIVE', null]);
    expect(clock.pendingTimers()).toBe(0);
    tracker.update({ connection: connected, status: 'RUNNING', lastEventAt: 0 });
    expect(labels).toEqual(['LIVE', null]);
  });

  it('uses a 30 s window', () => {
    expect(LIVE_STALE_WINDOW_MS).toBe(30_000);
  });
});
