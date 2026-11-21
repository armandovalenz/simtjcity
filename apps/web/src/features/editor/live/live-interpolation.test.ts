import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFakeMap } from '../map/testing/fake-map';
import { createLiveLayer } from './live-layer';
import {
  interpolatePoint,
  interpolationFraction,
  lerpHeading,
  type LiveTiming,
} from './live-interpolation';
import { LIVE_SRC, type LivePoint, type LivePoints } from './live-points';

const veh = (props: Record<string, unknown>, lon = -117.0, lat = 32.5): LivePoint => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { vehicleId: 'v1', headingDeg: 90, ...props },
});
const fc1 = (...f: LivePoint[]): LivePoints => ({ type: 'FeatureCollection', features: f });

describe('Feature: live interpolation', () => {
  it('fraction is clamped and exact at the ends', () => {
    const t: LiveTiming = { sampleReceivedAtMs: 1000, sampleIntervalMs: 500 };
    expect(interpolationFraction(900, t)).toBe(0);
    expect(interpolationFraction(1000, t)).toBe(0);
    expect(interpolationFraction(1250, t)).toBe(0.5);
    expect(interpolationFraction(5000, t)).toBe(1);
    expect(interpolationFraction(1000, { sampleReceivedAtMs: 1000, sampleIntervalMs: 0 })).toBe(1);
  });
  it('turns by the shortest arc', () => {
    expect(lerpHeading(350, 10, 0.5)).toBeCloseTo(0, 6);
    expect(lerpHeading(10, 350, 0.5)).toBeCloseTo(0, 6);
    expect(lerpHeading(0, 90, 0.25)).toBeCloseTo(22.5, 6);
  });
  it('a vehicle without prev stays at its current position', () => {
    const v = veh({});
    expect(interpolatePoint(v, 0.3)).toBe(v);
  });
  it('Property: endpoints are exact and positions stay within the segment', () => {
    const lonLat = fc.tuple(
      fc.double({ min: -179, max: 179, noNaN: true }),
      fc.double({ min: -85, max: 85, noNaN: true }),
    );
    const hdg = fc.double({ min: 0, max: 359.999, noNaN: true });
    fc.assert(
      fc.property(
        lonLat,
        lonLat,
        hdg,
        hdg,
        fc.double({ min: 0, max: 1, noNaN: true }),
        (a, b, h0, h1, f) => {
          const v = veh(
            { prevLon: a[0], prevLat: a[1], prevHeadingDeg: h0, headingDeg: h1 },
            b[0],
            b[1],
          );
          const at0 = interpolatePoint(v, 0);
          expect(at0.geometry.coordinates).toEqual([a[0], a[1]]);
          expect(at0.properties?.['headingDeg']).toBe(h0);
          const at1 = interpolatePoint(v, 1);
          expect(at1.geometry.coordinates).toEqual([b[0], b[1]]);
          expect(at1.properties?.['headingDeg']).toBe(h1);
          const mid = interpolatePoint(v, f).geometry.coordinates;
          const eps = 1e-9;
          expect(mid[0]).toBeGreaterThanOrEqual(Math.min(a[0], b[0]) - eps);
          expect(mid[0]).toBeLessThanOrEqual(Math.max(a[0], b[0]) + eps);
          expect(mid[1]).toBeGreaterThanOrEqual(Math.min(a[1], b[1]) - eps);
          expect(mid[1]).toBeLessThanOrEqual(Math.max(a[1], b[1]) + eps);
          // shortest arc: the turn from h0 never exceeds the shortest angular distance
          const hm = interpolatePoint(v, f).properties?.['headingDeg'] as number;
          const d = (x: number, y: number): number => Math.abs(((x - y + 540) % 360) - 180);
          expect(d(hm, h0)).toBeLessThanOrEqual(d(h1, h0) + 1e-6);
        },
      ),
    );
  });
});

function harness(reduced = false) {
  const map = createFakeMap();
  const clock = { t: 1000 };
  const queue: Array<() => void> = [];
  let cancelled = 0;
  const layer = createLiveLayer(map, {
    now: () => clock.t,
    requestFrame: (cb) => queue.push(cb),
    cancelFrame: () => {
      cancelled += 1;
      queue.length = 0;
    },
    reducedMotion: () => reduced,
  });
  const coords = (): number[] =>
    ((map.sources.get(LIVE_SRC)?.data as LivePoints).features[0]?.geometry.coordinates ??
      []) as number[];
  const step = (): void => queue.shift()?.();
  return { map, clock, queue, layer, coords, step, cancelled: () => cancelled };
}
const moving = fc1(veh({ prevLon: -117.1, prevLat: 32.4 }, -117.0, 32.5));
const timing: LiveTiming = { sampleReceivedAtMs: 1000, sampleIntervalMs: 1000 };

describe('Feature: live layer animation', () => {
  it('animates with rAF until f reaches 1, then stops requesting frames', () => {
    const h = harness();
    h.layer.setPoints(moving, timing);
    expect(h.coords()).toEqual([-117.1, 32.4]);
    expect(h.queue).toHaveLength(1);
    h.clock.t = 1500;
    h.step();
    expect(h.coords()[0]).toBeCloseTo(-117.05, 9);
    expect(h.queue).toHaveLength(1);
    h.clock.t = 2000;
    h.step();
    expect(h.coords()).toEqual([-117.0, 32.5]);
    expect(h.queue).toHaveLength(0);
    expect(h.map.sources.get(LIVE_SRC)?.setDataCalls).toBe(3);
  });
  it('a new sample cancels the pending frame', () => {
    const h = harness();
    h.layer.setPoints(moving, timing);
    h.layer.setPoints(moving, { sampleReceivedAtMs: 1000, sampleIntervalMs: 2000 });
    expect(h.cancelled()).toBe(1);
    expect(h.queue).toHaveLength(1);
  });
  it('dispose cancels the frame', () => {
    const h = harness();
    h.layer.setPoints(moving, timing);
    h.layer.dispose();
    expect(h.queue).toHaveLength(0);
  });
  it('reduced motion shows the current position and requests no frame', () => {
    const h = harness(true);
    h.layer.setPoints(moving, timing);
    expect(h.coords()).toEqual([-117.0, 32.5]);
    expect(h.queue).toHaveLength(0);
  });
  it('without timing nothing is interpolated', () => {
    const h = harness();
    h.layer.setPoints(moving);
    expect(h.coords()).toEqual([-117.0, 32.5]);
    expect(h.queue).toHaveLength(0);
  });
});
