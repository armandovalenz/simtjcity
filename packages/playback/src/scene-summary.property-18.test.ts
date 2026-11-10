import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GENERIC_GROUP, groupVehicles } from './grouper.js';
import { buildSceneSummary } from './scene-summary.js';
import { arbVehicleTypes } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 18: Scene_Summary counts add up
  it('Property 18: Scene_Summary counts add up (Validates: Requirements 10.9, 6.6)', () => {
    fc.assert(
      fc.property(
        fc.array(arbVehicleTypes, { maxLength: 80 }),
        fc.nat({ max: 500 }),
        fc.double({ min: 0, max: 90_000, noNaN: true }),
        fc.boolean(),
        (types, hidden, timeSeconds, terrainOn) => {
          const groups = groupVehicles(types.map((vehicleType) => ({ vehicleType })));
          const summary = buildSceneSummary({
            groups,
            totalCount: types.length + hidden,
            timeSeconds,
            durationSeconds: 86_400,
            mode: 'REPLAY',
            selected: null,
            terrainOn,
          });
          const sum = summary.perGroup.reduce((n, g) => n + g.count, 0);
          expect(summary.shownCount).toBe(sum);
          expect(summary.shownCount).toBe(types.length);
          // Shown never exceeds the total, and they differ only by the vehicles left out (6.6).
          expect(summary.totalCount - summary.shownCount).toBe(hidden);
          // Only non-empty groups, in group order, with Other last and only when non-zero.
          expect(summary.perGroup.map((g) => g.key)).toEqual(groups.order);
          expect(summary.perGroup.every((g) => g.count > 0)).toBe(true);
          const keys = summary.perGroup.map((g) => g.key);
          expect(keys.includes(GENERIC_GROUP) ? keys[keys.length - 1] : GENERIC_GROUP).toBe(
            GENERIC_GROUP,
          );
        },
      ),
    );
  });
});
