// Property 38 (Requirement 25.8): a dog walker's dog stays within 1 m of the walker and on the side of
// the path away from the road, for any path bearing, away side and walking direction.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DOG_LATERAL_METERS, dogOffsetMeters } from './pedestrian-appearance.js';

describe('dog walkers', () => {
  // Validates: Requirements 25.8
  it('Property 38: the dog is within 1 m of the walker and on the away side of the path for any bearing, side and leg', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
        fc.constantFrom<1 | -1>(1, -1),
        fc.boolean(),
        (pathBearingDeg, awaySide, forward) => {
          const heading = forward ? pathBearingDeg : pathBearingDeg + 180;
          const [e, n] = dogOffsetMeters(heading, awaySide, forward);
          expect(Math.hypot(e, n)).toBeLessThanOrEqual(1);
          const rad = (pathBearingDeg * Math.PI) / 180;
          // Independent construction: the physical away vector is the path's right normal times awaySide.
          const away = [awaySide * Math.cos(rad), awaySide * -Math.sin(rad)];
          expect(e * (away[0] as number) + n * (away[1] as number)).toBeCloseTo(
            DOG_LATERAL_METERS,
            9,
          );
        },
      ),
    );
  });
});
