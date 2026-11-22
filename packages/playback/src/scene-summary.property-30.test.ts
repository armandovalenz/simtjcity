import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_AMBIENT_PEDESTRIANS } from './constants.js';
import { groupVehicles } from './grouper.js';
import { buildSceneSummary } from './scene-summary.js';
import { arbVehicleTypes } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 30: Ambient pedestrians never change the vehicle summary
  it('Property 30: Ambient pedestrians never change the vehicle summary (Validates: Requirements 23.23, 23.8, 23.9)', () => {
    fc.assert(
      fc.property(
        fc.array(arbVehicleTypes, { maxLength: 60 }),
        fc.nat({ max: 40 }),
        fc.option(fc.integer({ min: 0, max: MAX_AMBIENT_PEDESTRIANS }), { nil: null }),
        (types, extraTotal, ambientCount) => {
          const groups = groupVehicles(types.map((vehicleType) => ({ vehicleType })));
          const base = {
            groups,
            totalCount: types.length + extraTotal,
            timeSeconds: 12,
            durationSeconds: 600,
            mode: 'REPLAY' as const,
            selected: null,
            terrainOn: false,
          };
          const without = buildSceneSummary({ ...base, ambientCount: null });
          const withAmbient = buildSceneSummary({ ...base, ambientCount });
          expect(withAmbient.perGroup).toEqual(without.perGroup);
          expect(withAmbient.shownCount).toBe(without.shownCount);
          expect(withAmbient.totalCount).toBe(without.totalCount);
          expect(withAmbient.ambient).toEqual(
            ambientCount === null ? null : { count: ambientCount },
          );
          expect(without.ambient).toBeNull();
        },
      ),
    );
  });
});
