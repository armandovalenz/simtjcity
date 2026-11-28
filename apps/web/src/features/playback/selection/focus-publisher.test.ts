import { describe, expect, it, vi } from 'vitest';
import { HelperMapFocusSchema } from '@simtj/contracts';
import {
  FOCUS_MIN_INTERVAL_MS,
  readFocus,
  startFocusPublisher,
  type FocusMap,
} from './focus-publisher';

function fakeMap(
  over: Partial<{ zoom: number; bearing: number; pitch: number; span: number }> = {},
) {
  const span = over.span ?? 0.01;
  const listeners = new Set<() => void>();
  const map = {
    getCenter: () => ({ lng: -117.0123456789, lat: 32.5123456789 }),
    getZoom: () => over.zoom ?? 15.123456,
    getBearing: () => over.bearing ?? -90,
    getPitch: () => over.pitch ?? 60,
    getBounds: () => ({
      getWest: () => -117.0 - span / 2,
      getSouth: () => 32.5 - span / 2,
      getEast: () => -117.0 + span / 2,
      getNorth: () => 32.5 + span / 2,
    }),
    on: (_: 'moveend', fn: () => void) => listeners.add(fn),
    off: (_: 'moveend', fn: () => void) => listeners.delete(fn),
  } satisfies FocusMap;
  return {
    map,
    moveEnd: () => {
      [...listeners].forEach((fn) => {
        fn();
      });
    },
    listeners,
  };
}

describe('readFocus', () => {
  it('reads center [lon, lat], zoom, bearing, pitch and bounds as a valid contract focus', () => {
    const focus = readFocus(fakeMap().map);
    expect(focus).not.toBeNull();
    expect(HelperMapFocusSchema.safeParse(focus).success).toBe(true);
    expect(focus?.center).toEqual([-117.012346, 32.512346]);
    expect(focus?.zoom).toBe(15.12);
    // MapLibre reports -90; the contract range is 0 to 360.
    expect(focus?.bearing).toBe(270);
    expect(focus?.pitch).toBe(60);
    expect(focus?.bounds).toEqual([-117.005, 32.495, -116.995, 32.505]);
  });

  it('drops bounds that exceed the allowed span instead of failing', () => {
    const focus = readFocus(fakeMap({ span: 1 }).map);
    expect(focus).not.toBeNull();
    expect(focus?.bounds).toBeUndefined();
    expect(focus?.center).toBeDefined();
  });

  it('normalizes a 360 bearing to 0', () => {
    expect(readFocus(fakeMap({ bearing: 360 }).map)?.bearing).toBe(0);
  });
});

describe('startFocusPublisher', () => {
  function setup() {
    let now = 10_000;
    const timers: { at: number; fn: () => void; id: number }[] = [];
    let nextId = 1;
    const published: unknown[] = [];
    const f = fakeMap();
    const off = startFocusPublisher({
      map: f.map,
      nowMs: () => now,
      setTimer: (fn, ms) => {
        const t = { at: now + ms, fn, id: nextId++ };
        timers.push(t);
        return t.id;
      },
      clearTimer: (id) => {
        const i = timers.findIndex((t) => t.id === id);
        if (i >= 0) timers.splice(i, 1);
      },
      publish: (focus) => published.push(focus),
    });
    const advance = (ms: number): void => {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at <= now) {
          timers.splice(timers.indexOf(t), 1);
          t.fn();
        }
      }
    };
    return { f, off, published, advance, timers };
  }

  it('publishes once at start, then on moveend at most once per second', () => {
    const { f, published, advance } = setup();
    expect(published).toHaveLength(1);
    // A burst of moveend events (a followed vehicle moves the camera constantly).
    for (let i = 0; i < 50; i += 1) {
      advance(10);
      f.moveEnd();
    }
    // 500 ms in: still only the first publish plus nothing yet.
    expect(published).toHaveLength(1);
    advance(FOCUS_MIN_INTERVAL_MS);
    // The trailing publish delivered the last view, once.
    expect(published).toHaveLength(2);
    advance(5 * FOCUS_MIN_INTERVAL_MS);
    expect(published).toHaveLength(2);
  });

  it('publishes immediately when the interval has already passed', () => {
    const { f, published, advance } = setup();
    advance(FOCUS_MIN_INTERVAL_MS + 1);
    f.moveEnd();
    expect(published).toHaveLength(2);
  });

  it('never publishes per frame: no moveend, no publish', () => {
    const { published, advance } = setup();
    advance(60_000);
    expect(published).toHaveLength(1);
  });

  it('stops listening and cancels the pending publish on unsubscribe', () => {
    const { f, off, published, advance, timers } = setup();
    advance(10);
    f.moveEnd();
    expect(timers).toHaveLength(1);
    off();
    expect(f.listeners.size).toBe(0);
    expect(timers).toHaveLength(0);
    advance(FOCUS_MIN_INTERVAL_MS * 2);
    f.moveEnd();
    expect(published).toHaveLength(1);
  });

  it('spy: the publisher never touches the map except through the reader', () => {
    const f = fakeMap();
    const getCenter = vi.spyOn(f.map, 'getCenter');
    const off = startFocusPublisher({
      map: f.map,
      nowMs: () => 0,
      setTimer: () => 1,
      clearTimer: () => undefined,
      publish: () => undefined,
    });
    expect(getCenter).toHaveBeenCalledTimes(1);
    off();
  });
});
