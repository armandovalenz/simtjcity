import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createInterpolator, interpolateAt, type VehicleState } from './interpolator.js';
import { arbTrackWindow } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 6: Frame times are reproduced exactly
  it('Property 6: Frame times are reproduced exactly (Validates: Requirements 4.12)', () => {
    fc.assert(
      fc.property(arbTrackWindow, (w) => {
        const interpolator = createInterpolator(w);
        const out: VehicleState[] = [];
        w.tracks.forEach((tr, trackIndex) => {
          tr.times.forEach((time, i) => {
            const expected = { lon: tr.lon[i], lat: tr.lat[i], headingDeg: tr.headingDeg[i] };
            const reference = interpolateAt(w, time).find((s) => s.trackIndex === trackIndex);
            expect(reference).toMatchObject(expected);
            const n = interpolator.sample(time, out);
            expect(out.slice(0, n).find((s) => s.trackIndex === trackIndex)).toMatchObject(
              expected,
            );
          });
        });
      }),
    );
  });
});
