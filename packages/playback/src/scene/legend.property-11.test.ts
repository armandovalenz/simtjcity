import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { groupVehicles } from '../grouper.js';
import { arbVisibleVehicles } from '../testing/scene-arbitraries.js';
import { buildLegend } from './legend.js';

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 11: Legend counts equal the Vehicle_Grouper counts
  it('Property 11: Legend counts equal the Vehicle_Grouper counts (Validates: Requirements 11.6, 11.7, 11.8)', () => {
    fc.assert(
      fc.property(arbVisibleVehicles, (vehicles) => {
        const groups = groupVehicles(vehicles);
        const rows = buildLegend(groups);
        expect(rows.map((r) => r.key)).toEqual(groups.order);
        for (const r of rows) expect(r.count).toBe(groups.counts.get(r.key));
        expect(rows.reduce((sum, r) => sum + r.count, 0)).toBe(vehicles.length);
      }),
    );
  });
});
