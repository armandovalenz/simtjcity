import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOLLOW_PARAMS as P,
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
  bounds: [-117.13, 32.27, -116.55, 32.58],
};
const arbStep = fc.record({
  heading: fc.oneof(
    fc.constantFrom(359, 1, 0, 180, 90, 270),
    fc.double({ min: 0, max: 359.9, noNaN: true, noDefaultInfinity: true }),
  ),
  ground: fc.double({ min: 0, max: 500, noNaN: true, noDefaultInfinity: true }),
  dt: fc.double({ min: 0.001, max: 0.25, noNaN: true, noDefaultInfinity: true }),
  speed: fc.constantFrom(...PLAYBACK_SPEEDS),
});
const targetOf = (heading: number, ground: number): FollowTargetState => ({
  position: [-117.02, 32.52],
  headingDeg: heading,
  speedMps: 8,
  groundHeightM: ground,
});
const arc = (a: number, b: number): number => Math.abs(((((b - a) % 360) + 540) % 360) - 180);

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 33: Follow orientation changes are rate-limited
  it('Property 33: Follow orientation changes are rate-limited (Validates: Requirements 22.7, 22.25)', () => {
    fc.assert(
      fc.property(
        fc.array(arbStep, { minLength: 1, maxLength: 100 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 359 }),
        (steps, reduced, constHeading) => {
          let s: FollowState = initialFollowState();
          let first = true;
          for (const st of steps) {
            const prevBearing = s.bearing;
            const prevVs = s.verticalSpeedMps;
            const step = stepFollow(
              s,
              targetOf(st.heading, st.ground),
              st.dt,
              st.speed,
              P,
              limits,
              reduced,
            );
            const dt = Math.min(st.dt, CAMERA_MAX_DT_SECONDS);
            if (!first && prevBearing !== null) {
              if (reduced) expect(step.bearing).toBe(prevBearing);
              expect(arc(prevBearing, step.bearing)).toBeLessThanOrEqual(
                P.maxRotationDegPerSecond * dt + 1e-9,
              );
              if (!reduced) {
                expect(Math.abs(step.state.verticalSpeedMps)).toBeLessThanOrEqual(
                  P.maxVerticalSpeedMps + 1e-9,
                );
                expect(Math.abs(step.state.verticalSpeedMps - prevVs)).toBeLessThanOrEqual(
                  P.maxVerticalAccelMps2 * dt + 1e-9,
                );
              }
            }
            first = false;
            s = step.state;
          }

          // Convergence on a constant heading (not under reduced motion).
          let c = stepFollow(
            initialFollowState(),
            targetOf((constHeading + 180) % 360, 0),
            0.1,
            1,
            P,
            limits,
            false,
          ).state;
          for (let i = 0; i < 400; i += 1) {
            c = stepFollow(c, targetOf(constHeading, 0), 0.1, 16, P, limits, false).state;
          }
          expect(arc(c.bearing as number, constHeading)).toBeLessThan(1e-3);
        },
      ),
    );
  });
});
