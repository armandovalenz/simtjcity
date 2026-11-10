import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { interpolateAt } from './interpolator.js';
import { arbTrackWindow } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 4: Interpolated positions stay between the bracketing frames
  it('Property 4: Interpolated positions stay between the bracketing frames (Validates: Requirements 4.10)', () => {
    fc.assert(
      fc.property(arbTrackWindow, fc.double({ min: 0, max: 1, noNaN: true }), (w, fraction) => {
        const t = w.startSimTimeSeconds + fraction * (w.endSimTimeSeconds - w.startSimTimeSeconds);
        const states = interpolateAt(w, t);
        const active = w.tracks.filter(
          (tr) =>
            tr.times.length > 0 &&
            (tr.times[0] as number) <= t &&
            t <= (tr.times[tr.times.length - 1] as number),
        );
        // A vehicle is present exactly while t lies inside its first and last frame (4.8).
        expect(states.map((s) => s.vehicleId)).toEqual(active.map((a) => a.vehicleId));
        for (const s of states) {
          const tr = w.tracks[s.trackIndex];
          if (tr === undefined) throw new Error('missing track');
          let i = 0;
          while (i < tr.times.length - 1 && (tr.times[i + 1] as number) <= t) i += 1;
          const j = Math.min(i + 1, tr.times.length - 1);
          expect(s.lon).toBeGreaterThanOrEqual(Math.min(tr.lon[i] as number, tr.lon[j] as number));
          expect(s.lon).toBeLessThanOrEqual(Math.max(tr.lon[i] as number, tr.lon[j] as number));
          expect(s.lat).toBeGreaterThanOrEqual(Math.min(tr.lat[i] as number, tr.lat[j] as number));
          expect(s.lat).toBeLessThanOrEqual(Math.max(tr.lat[i] as number, tr.lat[j] as number));
        }
      }),
    );
  });
});
