import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createInterpolator, interpolateAt, type VehicleState } from './interpolator.js';
import { arbTrackWindow } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 3: Playback position depends only on simulation time
  it('Property 3: Playback position depends only on simulation time (Validates: Requirements 4.9)', () => {
    fc.assert(
      fc.property(
        arbTrackWindow,
        fc.array(fc.double({ min: -2, max: 80, noNaN: true, noDefaultInfinity: true }), {
          minLength: 1,
          maxLength: 30,
        }),
        (w, times) => {
          const interpolator = createInterpolator(w);
          const out: VehicleState[] = [];
          for (const t of times) {
            const reference = interpolateAt(w, t);
            // The stateful sampler, after any history of earlier calls, equals the stateless one.
            const n = interpolator.sample(t, out);
            expect(out.slice(0, n)).toEqual(reference);
            // And the stateless one gives the same answer every time.
            expect(interpolateAt(w, t)).toEqual(reference);
          }
        },
      ),
    );
  });
});
