import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { iconClassFor } from './icon-class.js';
import { createInterpolator, interpolateAt, type VehicleState } from './interpolator.js';
import { buildReplayFeatures } from './replay-frame.js';
import { arbTrackWindow, arbVehicleStates } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 23: The replay frame builder keeps position, heading and class
  it('Property 23: The replay frame builder keeps position, heading and class (Validates: Requirements 16.14, 16.4, 16.6, 17.5, 17.6)', () => {
    const check = (states: readonly VehicleState[]): void => {
      const features = buildReplayFeatures(states);
      expect(features).toHaveLength(states.length);
      states.forEach((s, i) => {
        const f = features[i] as (typeof features)[number];
        expect(f.type).toBe('Feature');
        expect(f.geometry).toEqual({ type: 'Point', coordinates: [s.lon, s.lat] });
        expect(f.properties).toEqual({
          vehicleId: s.vehicleId,
          iconClass: iconClassFor(s.vehicleType),
          headingDeg: s.headingDeg,
        });
      });
    };
    fc.assert(fc.property(arbVehicleStates, check));
    fc.assert(
      fc.property(
        arbTrackWindow,
        fc.array(fc.double({ min: -2, max: 80, noNaN: true, noDefaultInfinity: true }), {
          minLength: 1,
          maxLength: 10,
        }),
        (w, times) => {
          const interpolator = createInterpolator(w);
          const out: VehicleState[] = [];
          for (const t of times) {
            const reference = interpolateAt(w, t);
            check(reference);
            // A stateful sampler with any earlier history gives the same frame as a fresh one.
            const n = interpolator.sample(t, out);
            expect(buildReplayFeatures(out.slice(0, n))).toEqual(buildReplayFeatures(reference));
            const fresh = createInterpolator(w);
            const m = fresh.sample(t, []);
            expect(m).toBe(n);
          }
        },
      ),
    );
  });
});
