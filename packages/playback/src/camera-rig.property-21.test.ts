import { SERVICE_REGION_BBOX_WGS84 } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOLLOW_PARAMS as P,
  followRateForSpeed,
  initialFollowState,
  stepFollow,
  type FollowState,
  type FollowTargetState,
  type RigLimits,
} from './camera-rig.js';
import { CAMERA_MAX_DT_SECONDS, PLAYBACK_SPEEDS } from './constants.js';

const limits: RigLimits = {
  minZoom: 0,
  maxZoom: 22,
  pitchMin: 0,
  pitchMax: 70,
  bounds: [...SERVICE_REGION_BBOX_WGS84],
};
const M_LAT = 111_320;

/** Splits `total` into two pieces, each cut into equal steps of at most the cap. */
function partition(total: number, fraction: number, n1Extra: number, n2Extra: number): number[] {
  const a = total * fraction;
  const parts = (piece: number, extra: number): number[] => {
    const n = Math.max(1, Math.ceil(piece / CAMERA_MAX_DT_SECONDS) + extra);
    return Array.from({ length: n }, () => piece / n);
  };
  return [...parts(a, n1Extra), ...parts(total - a, n2Extra)].filter((d) => d > 0);
}

const arbCase = fc.record({
  lon: fc.double({ min: -117.1, max: -116.6, noNaN: true, noDefaultInfinity: true }),
  lat: fc.double({ min: 32.3, max: 32.55, noNaN: true, noDefaultInfinity: true }),
  startHeading: fc.double({ min: 0, max: 359, noNaN: true, noDefaultInfinity: true }),
  heading: fc.double({ min: 0, max: 359, noNaN: true, noDefaultInfinity: true }),
  speedMps: fc.double({ min: 0, max: 30, noNaN: true, noDefaultInfinity: true }),
  eastM: fc.double({ min: -90, max: 90, noNaN: true, noDefaultInfinity: true }),
  northM: fc.double({ min: -90, max: 90, noNaN: true, noDefaultInfinity: true }),
  speed: fc.constantFrom(...PLAYBACK_SPEEDS),
  total: fc.double({ min: 0.1, max: 1, noNaN: true, noDefaultInfinity: true }),
  f1: fc.double({ min: 0.05, max: 0.95, noNaN: true, noDefaultInfinity: true }),
  f2: fc.double({ min: 0.05, max: 0.95, noNaN: true, noDefaultInfinity: true }),
  extra: fc.nat({ max: 5 }),
});

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 21: Follow smoothing does not depend on the frame rate
  it('Property 21: Follow smoothing does not depend on the frame rate (Validates: Requirements 17.4, 17.23)', () => {
    const rates = PLAYBACK_SPEEDS.map((s) => followRateForSpeed(s, P));
    for (let i = 1; i < rates.length; i += 1) {
      expect(rates[i] as number).toBeGreaterThanOrEqual(rates[i - 1] as number);
    }
    expect(followRateForSpeed(1, P)).toBe(P.rateAt1x);
    expect(followRateForSpeed(16, P)).toBe(P.rateAt16x);
    fc.assert(
      fc.property(arbCase, (c) => {
        const startTarget: FollowTargetState = {
          position: [c.lon, c.lat],
          headingDeg: c.startHeading,
          speedMps: c.speedMps,
          groundHeightM: 0,
        };
        const mLon = M_LAT * Math.cos((c.lat * Math.PI) / 180);
        const target: FollowTargetState = {
          position: [c.lon + c.eastM / mLon, c.lat + c.northM / M_LAT],
          headingDeg: c.heading,
          speedMps: c.speedMps,
          groundHeightM: 0,
        };
        // The first step sets the focus; a zero-dt step applies the Deadzone to the new target.
        const first = stepFollow(
          initialFollowState(),
          startTarget,
          0.016,
          c.speed,
          P,
          limits,
          false,
        );
        const primed = stepFollow(first.state, target, 0, c.speed, P, limits, false).state;
        const run = (dts: number[]): FollowState =>
          dts.reduce((s, dt) => stepFollow(s, target, dt, c.speed, P, limits, false).state, primed);
        const a = run(partition(c.total, c.f1, c.extra, 0));
        const b = run(partition(c.total, c.f2, 0, c.extra));
        expect(Math.abs(a.cameraM[0] - b.cameraM[0])).toBeLessThan(1e-9);
        expect(Math.abs(a.cameraM[1] - b.cameraM[1])).toBeLessThan(1e-9);

        // Closed form: goal + (start - goal) * exp(-rate * T). The goal is the focus plus look-ahead.
        const rate = followRateForSpeed(c.speed, P);
        const look =
          c.speedMps < P.stoppedSpeedMps
            ? 0
            : P.lookAheadMaxMeters * Math.min(1, c.speedMps / P.lookAheadFullSpeedMps);
        const h = (c.heading * Math.PI) / 180;
        const goal = [
          primed.focusM[0] + look * Math.sin(h),
          primed.focusM[1] + look * Math.cos(h),
        ] as const;
        const decay = Math.exp(-rate * c.total);
        const expectedE = goal[0] + (primed.cameraM[0] - goal[0]) * decay;
        const expectedN = goal[1] + (primed.cameraM[1] - goal[1]) * decay;
        expect(Math.abs(a.cameraM[0] - expectedE)).toBeLessThan(1e-9);
        expect(Math.abs(a.cameraM[1] - expectedN)).toBeLessThan(1e-9);

        // A step above the cap equals a step of exactly the cap.
        const capped = stepFollow(primed, target, CAMERA_MAX_DT_SECONDS, c.speed, P, limits, false);
        const over = stepFollow(primed, target, 0.5, c.speed, P, limits, false);
        expect(over.state.cameraM).toEqual(capped.state.cameraM);
      }),
    );
  });
});
