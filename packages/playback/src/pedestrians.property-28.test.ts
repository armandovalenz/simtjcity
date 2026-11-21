import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  PEDESTRIAN_FADE_ZOOM_END,
  PEDESTRIAN_FADE_ZOOM_START,
  PLAYBACK_SPEEDS,
} from './constants.js';
import { advancePedestrianTime, pedestrianOpacity } from './pedestrians.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 28: Pedestrian time is capped, never frozen while playing, and the fade is monotone
  it('Property 28: Pedestrian time is capped, never frozen while playing, and the fade is monotone (Validates: Requirements 18.25, 18.26, 18.27)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            speed: fc.constantFrom(...PLAYBACK_SPEEDS),
            wallDt: fc.double({ min: 0.001, max: 0.25, noNaN: true, noDefaultInfinity: true }),
            paused: fc.boolean(),
            seekTo: fc.option(
              fc.double({ min: 0, max: 600, noNaN: true, noDefaultInfinity: true }),
              {
                nil: null,
              },
            ),
          }),
          { maxLength: 100 },
        ),
        fc.double({ min: 1, max: 8, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 600, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 30, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 30, noNaN: true, noDefaultInfinity: true }),
        (steps, cap, startTau, z1, z2) => {
          let tau = startTau;
          for (const st of steps) {
            if (st.seekTo !== null) {
              // At a seek, scrub or step Pedestrian_Time is the clock time (18.25).
              tau = st.seekTo;
              continue;
            }
            const simDelta = st.paused ? 0 : st.speed * st.wallDt;
            const next = advancePedestrianTime(tau, simDelta, st.speed, cap);
            expect(next).toBeGreaterThanOrEqual(tau);
            expect(next - tau).toBeLessThanOrEqual(cap * st.wallDt + 1e-9);
            if (simDelta > 0) expect(next).toBeGreaterThan(tau);
            else expect(next).toBe(tau);
            tau = next;
          }

          const lo = Math.min(z1, z2);
          const hi = Math.max(z1, z2);
          const oLo = pedestrianOpacity(lo, PEDESTRIAN_FADE_ZOOM_START, PEDESTRIAN_FADE_ZOOM_END);
          const oHi = pedestrianOpacity(hi, PEDESTRIAN_FADE_ZOOM_START, PEDESTRIAN_FADE_ZOOM_END);
          expect(oLo).toBeLessThanOrEqual(oHi);
          expect(oLo).toBeGreaterThanOrEqual(0);
          expect(oHi).toBeLessThanOrEqual(1);
          if (lo <= PEDESTRIAN_FADE_ZOOM_START) expect(oLo).toBe(0);
          if (hi >= PEDESTRIAN_FADE_ZOOM_END) expect(oHi).toBe(1);
        },
      ),
    );
  });
});
