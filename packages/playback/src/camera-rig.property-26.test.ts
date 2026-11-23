import { SERVICE_REGION_BBOX_WGS84 } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOLLOW_PARAMS as P,
  applyCameraOp,
  initialFollowState,
  stepFollow,
  type FollowState,
  type RigLimits,
} from './camera-rig.js';
import { PLAYBACK_SPEEDS } from './constants.js';
import {
  arbCameraOps,
  arbFollowTarget,
  arbRigLimits,
  arbViewWithin,
} from './testing/arbitraries.js';

const M_LAT = 111_320;
const arbScenario = arbRigLimits.chain((limits) =>
  fc.record({
    limits: fc.constant(limits),
    view: arbViewWithin(limits),
    ops: arbCameraOps(100),
    steps: fc.array(
      fc.record({
        target: arbFollowTarget(limits.bounds),
        dt: fc.double({ min: 0, max: 0.5, noNaN: true, noDefaultInfinity: true }),
        speed: fc.constantFrom(...PLAYBACK_SPEEDS),
        reduced: fc.boolean(),
      }),
      { maxLength: 100 },
    ),
  }),
);

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 26: Camera views and follow steps stay inside the limits
  it('Property 26: Camera views and follow steps stay inside the limits (Validates: Requirements 21.2, 21.3, 22.5, 22.6, 22.7, 22.23)', () => {
    fc.assert(
      fc.property(arbScenario, ({ limits, view, ops, steps }) => {
        const [minLon, minLat, maxLon, maxLat] = limits.bounds;
        const inside = (c: readonly [number, number]): boolean =>
          c[0] >= minLon && c[0] <= maxLon && c[1] >= minLat && c[1] <= maxLat;

        let v = view;
        for (const op of ops) {
          v = applyCameraOp(v, op, limits, { w: 1000, h: 800 });
          expect(v.pitch).toBeGreaterThanOrEqual(limits.pitchMin);
          expect(v.pitch).toBeLessThanOrEqual(limits.pitchMax);
          expect(v.zoom).toBeGreaterThanOrEqual(limits.minZoom);
          expect(v.zoom).toBeLessThanOrEqual(limits.maxZoom);
          expect(inside(v.center)).toBe(true);
          expect(v.bearing).toBeGreaterThan(-180);
          expect(v.bearing).toBeLessThanOrEqual(180);
        }

        let s: FollowState = initialFollowState();
        for (const st of steps) {
          const step = stepFollow(s, st.target, st.dt, st.speed, P, limits, st.reduced);
          expect(inside(step.center)).toBe(true);
          expect(step.bearing).toBeGreaterThan(-180);
          expect(step.bearing).toBeLessThanOrEqual(180);
          // A follow step returns a center, a bearing and a vertical offset only.
          expect(Object.keys(step).sort()).toEqual(
            ['bearing', 'center', 'cut', 'state', 'verticalOffsetM'].sort(),
          );
          s = step.state;
        }
      }),
    );

    // Convergence part, on a target far from any bound so no clamp applies.
    const wide: RigLimits = {
      minZoom: 0,
      maxZoom: 22,
      pitchMin: 0,
      pitchMax: 70,
      bounds: [...SERVICE_REGION_BBOX_WGS84],
    };
    fc.assert(
      fc.property(
        arbFollowTarget([-117.0, 32.4, -116.9, 32.5]),
        fc.constantFrom(...PLAYBACK_SPEEDS),
        (target, speed) => {
          let s = initialFollowState();
          let last = stepFollow(s, target, 0.1, speed, P, wide, false);
          s = last.state;
          for (let i = 0; i < 300; i += 1) {
            last = stepFollow(s, target, 0.1, speed, P, wide, false);
            s = last.state;
          }
          const lat0 = target.position[1];
          const east = Math.abs(
            (last.center[0] - target.position[0]) * M_LAT * Math.cos((lat0 * Math.PI) / 180),
          );
          const north = Math.abs((last.center[1] - target.position[1]) * M_LAT);
          const limit =
            P.deadzoneMeters + (target.speedMps < P.stoppedSpeedMps ? 0 : P.lookAheadMaxMeters);
          expect(east).toBeLessThanOrEqual(limit + 1e-6);
          expect(north).toBeLessThanOrEqual(limit + 1e-6);
        },
      ),
    );
  });
});
