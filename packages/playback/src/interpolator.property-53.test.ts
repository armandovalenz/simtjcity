import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DecodedChunk, DecodedTrack } from './decoder.js';
import { GAP_FACTOR } from './decoder.js';
import { createInterpolator, interpolateAt, type VehicleState } from './interpolator.js';
import { buildTrackWindow } from './track-window.js';

// Intervals are multiples of 4 and steps are exact multiples of the interval, so
// `GAP_FACTOR * interval` and every frame time are exact in binary floating point.
const arbInterval = fc.constantFrom(4, 8, 12, 20);
const arbStepFactor = fc.constantFrom(0.5, 1, 1.25, 2, 3, 10);

function buildWindow(interval: number, factors: readonly number[]) {
  const times = [0];
  for (const k of factors) times.push((times[times.length - 1] as number) + k * interval);
  const n = times.length;
  const track: DecodedTrack = {
    vehicleId: 'veh0',
    vehicleType: 'passenger',
    times: Float64Array.from(times),
    lon: Float64Array.from(times, (_, i) => -117 + i * 0.001),
    lat: Float64Array.from(times, (_, i) => 32.5 + i * 0.001),
    speedMps: new Float64Array(n),
    headingDeg: new Float64Array(n),
    maxGapSeconds: GAP_FACTOR * interval,
  };
  const chunk: DecodedChunk = {
    runId: 'run-a',
    chunkIndex: 1,
    startSimTimeSeconds: 0,
    endSimTimeSeconds: times[n - 1] as number,
    sampleIntervalSeconds: interval,
    frameCount: n,
    tracks: [track],
  };
  return { w: buildTrackWindow([chunk]), times, track };
}

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 53: A vehicle is never drawn inside a gap larger than the threshold
  it('Property 53: A vehicle is never drawn inside a gap larger than the threshold (Validates: Requirements 4.14)', () => {
    fc.assert(
      fc.property(
        arbInterval,
        fc.array(arbStepFactor, { minLength: 1, maxLength: 12 }),
        fc.nat({ max: 11 }),
        fc.double({ min: 0.01, max: 0.99, noNaN: true }),
        (interval, factors, segment, fraction) => {
          const { w, times } = buildWindow(interval, factors);
          const i = segment % factors.length;
          const t0 = times[i] as number;
          const t1 = times[i + 1] as number;
          const t = t0 + fraction * (t1 - t0);
          fc.pre(t > t0 && t < t1);
          const expectRendered = t1 - t0 <= GAP_FACTOR * interval;

          const ref = interpolateAt(w, t);
          const out: VehicleState[] = [];
          const count = createInterpolator(w).sample(t, out);

          expect(ref.length).toBe(expectRendered ? 1 : 0);
          expect(count).toBe(ref.length);
          expect(out.slice(0, count)).toEqual(ref);
          if (expectRendered) {
            const s = ref[0] as VehicleState;
            const lo = -117 + i * 0.001;
            expect(s.lon).toBeGreaterThanOrEqual(lo);
            expect(s.lon).toBeLessThanOrEqual(-117 + (i + 1) * 0.001);
          }
          // The frames on either side of a gap still render exactly (4.12).
          expect(interpolateAt(w, t0)).toHaveLength(1);
          expect(interpolateAt(w, t1)).toHaveLength(1);
        },
      ),
    );
  });
});
