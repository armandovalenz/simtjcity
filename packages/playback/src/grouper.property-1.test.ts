import { RENDERED_VEHICLE_TYPES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GENERIC_GROUP, groupKeyFor, groupVehicles } from './grouper.js';
import { arbVehicleTypes } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 1: Vehicle grouping is a partition by rendered type
  it('Property 1: Vehicle grouping is a partition by rendered type (Validates: Requirements 2.11)', () => {
    fc.assert(
      fc.property(fc.array(arbVehicleTypes, { maxLength: 80 }), (types) => {
        const vehicles = types.map((vehicleType) => ({ vehicleType }));
        const g = groupVehicles(vehicles);
        const all = [...g.members.values()].flat().sort((a, b) => a - b);
        // Every vehicle is in exactly one group.
        expect(all).toEqual(vehicles.map((_v, i) => i));
        for (const [key, indexes] of g.members) {
          expect(g.counts.get(key)).toBe(indexes.length);
          for (const i of indexes) expect(groupKeyFor(types[i] as string)).toBe(key);
        }
        // Rendered types keep their own group, unknown types share the generic one.
        const rendered = new Set<string>(RENDERED_VEHICLE_TYPES);
        const unknown = new Set(types.filter((t) => !rendered.has(t)));
        expect(g.unknownTypes).toEqual(unknown);
        expect(g.members.has(GENERIC_GROUP)).toBe(unknown.size > 0);
        // Only non-empty groups are listed, in contract order with the generic group last.
        const expectedOrder = [...RENDERED_VEHICLE_TYPES, GENERIC_GROUP].filter((k) =>
          g.members.has(k),
        );
        expect(g.order).toEqual(expectedOrder);
      }),
    );
  });
});
