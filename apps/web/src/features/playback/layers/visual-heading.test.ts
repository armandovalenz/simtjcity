// Smoothed visual heading in the Vehicle_Layer (task 31.7; Requirement 16.21). `visualHeading` is the
// only function that decides the drawn heading; the layer uses it for the instance rotation only.
import type { DecodedTrack } from '@simtj/playback';
import { describe, expect, it } from 'vitest';
import { headingToRotationZ } from './placement';
import { visualHeading } from './vehicle-layer';

const corner: DecodedTrack = {
  vehicleId: 'v',
  vehicleType: 'passenger',
  times: Float64Array.from([0, 1, 2, 3, 4]),
  lon: Float64Array.from([0, 0, 0, 0, 0]),
  lat: Float64Array.from([0, 0, 0, 0, 0]),
  speedMps: Float64Array.from([5, 5, 5, 5, 5]),
  headingDeg: Float64Array.from([0, 0, 90, 90, 90]),
};

describe('visualHeading', () => {
  it('returns the raw heading with smoothing off, or for a missing track', () => {
    expect(visualHeading(corner, 1.5, 45, false)).toBe(45);
    expect(visualHeading(undefined, 1.5, 45, true)).toBe(45);
  });

  it('changes in steps smaller than the raw 90 degree jump across a corner', () => {
    const times = [1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4];
    const smoothed = times.map((t) => visualHeading(corner, t, Number.NaN, true));
    const rotations = smoothed.map((h) => headingToRotationZ(h));
    let largestStep = 0;
    for (let i = 1; i < rotations.length; i += 1) {
      largestStep = Math.max(
        largestStep,
        Math.abs((rotations[i] as number) - (rotations[i - 1] as number)),
      );
    }
    expect(largestStep).toBeLessThan(Math.PI / 2);
    // It never leaves the arc between the two sides of the corner.
    for (const h of smoothed) {
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(90);
    }
  });

  it('equals the raw heading on a constant stretch and leaves the track untouched', () => {
    expect(visualHeading(corner, 3.5, 90, true)).toBe(90);
    expect(Array.from(corner.headingDeg)).toEqual([0, 0, 90, 90, 90]);
  });
});
