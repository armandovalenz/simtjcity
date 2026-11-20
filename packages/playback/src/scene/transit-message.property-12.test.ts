import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { transitMessage } from './scene-mode.js';

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 12: The transit message is total and the No_Transit_Note needs a count of zero
  it('Property 12: The transit message is total and the No_Transit_Note needs a count of zero (Validates: Requirements 13.2, 13.3, 13.4, 13.8)', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constant(undefined), fc.constant(0), fc.integer({ min: 1, max: 500 })),
        fc.boolean(),
        (transitRouteCount, busVehiclesSeen) => {
          const message = transitMessage({ transitRouteCount, busVehiclesSeen });
          expect(['noTransitLines', 'transitUndetermined', 'transitNoBusRan', 'none']).toContain(
            message,
          );
          // The note needs a count of exactly 0 and no bus seen.
          expect(message === 'noTransitLines').toBe(transitRouteCount === 0 && !busVehiclesSeen);
          if (transitRouteCount !== 0) expect(message).not.toBe('noTransitLines');
        },
      ),
    );
  });
});
