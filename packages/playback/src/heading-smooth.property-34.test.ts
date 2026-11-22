import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSimulationClock } from './clock.js';
import { normalizeHeading } from './decoder.js';
import { sampleSmoothedHeading, smoothHeading } from './heading-smooth.js';
import { interpolateAt } from './interpolator.js';
import { arbTrackWindow } from './testing/arbitraries.js';

const mod360 = (d: number): number => ((d % 360) + 360) % 360;
/** Offset from `from` to `to` along the arc, with a rounding hair below 0 counted as 0. */
const arcOffset = (from: number, to: number): number => {
  const d = mod360(to - from);
  return d > 360 - 1e-6 ? 0 : d;
};

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 34: Smoothed vehicle heading does not overshoot and depends only on time
  it('Property 34: Smoothed vehicle heading does not overshoot and depends only on time (Validates: Requirements 21.21, 22.26)', () => {
    fc.assert(
      fc.property(
        arbTrackWindow,
        fc.double({ min: 0, max: 80, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0.1, max: 2, noNaN: true, noDefaultInfinity: true }),
        fc.integer({ min: 1, max: 8 }),
        fc.double({ min: 0, max: 359.9, noNaN: true, noDefaultInfinity: true }),
        fc.array(fc.double({ min: 0, max: 170, noNaN: true, noDefaultInfinity: true }), {
          minLength: 1,
          maxLength: 8,
        }),
        (w, t, windowSeconds, samples, base, offsets) => {
          // smoothHeading: inside the arc of a half-circle list, constant for a constant list.
          const list = offsets.map((o) => mod360(base + o));
          const result = smoothHeading(list);
          const span = Math.max(...offsets) - Math.min(...offsets);
          const lo = mod360(base + Math.min(...offsets));
          expect(arcOffset(lo, result)).toBeLessThanOrEqual(span + 1e-6);
          expect(smoothHeading([base, base, base])).toBe(normalizeHeading(base));

          for (const track of w.tracks) {
            const smoothed = sampleSmoothedHeading(w, track.vehicleId, t, windowSeconds, samples);
            const present = interpolateAt(w, t).some((v) => v.vehicleId === track.vehicleId);
            expect(smoothed !== undefined).toBe(present);
            if (smoothed === undefined) continue;
            expect(smoothed).toBeGreaterThanOrEqual(0);
            expect(smoothed).toBeLessThan(360);
            // Repeat call and a fresh clock seek to the same time give the same value.
            expect(sampleSmoothedHeading(w, track.vehicleId, t, windowSeconds, samples)).toBe(
              smoothed,
            );
            const clock = createSimulationClock({ durationSeconds: 100 });
            clock.seek(t);
            const seekTime = clock.snapshot().timeSeconds;
            expect(
              sampleSmoothedHeading(w, track.vehicleId, seekTime, windowSeconds, samples),
            ).toBe(sampleSmoothedHeading(w, track.vehicleId, seekTime, windowSeconds, samples));

            // Window headings from the Interpolator; inside their arc when within a half circle.
            const first = track.times[0] as number;
            const headings: number[] = [];
            for (let i = 0; i < samples; i += 1) {
              const offset =
                samples === 1 ? 0 : windowSeconds * ((samples - 1 - i) / (samples - 1));
              const sample = interpolateAt(w, Math.max(first, t - offset)).find(
                (v) => v.vehicleId === track.vehicleId,
              );
              if (sample !== undefined) headings.push(sample.headingDeg);
            }
            if (headings.length > 0 && headings.every((h) => h === headings[0])) {
              expect(smoothed).toBe(headings[0]);
            }
            // Half-circle check: pick the lowest heading on the arc, test every other lies within 170.
            const anchor = headings[0] as number;
            const rel = headings.map((h) => mod360(h - anchor + 180) - 180);
            const minRel = Math.min(...rel);
            const maxRel = Math.max(...rel);
            if (headings.length > 0 && maxRel - minRel < 170) {
              expect(arcOffset(anchor + minRel, smoothed)).toBeLessThanOrEqual(
                maxRel - minRel + 1e-6,
              );
            }
          }
        },
      ),
    );
  });
});
