import { RENDERED_VEHICLE_TYPES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { groupKeyFor } from './grouper.js';
import { isSelectableVehicleType, selectionIconFor } from './vehicle-selection.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 41: Only cars and motorcycles are selectable
  it('Property 41: Only cars and motorcycles are selectable (Validates: Requirements 27.1)', () => {
    const anyType = fc.oneof(
      fc.constantFrom(...RENDERED_VEHICLE_TYPES),
      fc.string({ maxLength: 12 }),
      fc.constantFrom('__generic', 'Passenger', 'passenger ', 'motorcycle2', ''),
    );
    fc.assert(
      fc.property(anyType, (type) => {
        const key = groupKeyFor(type);
        const expected = key === 'passenger' || key === 'taxi' || key === 'motorcycle';
        expect(isSelectableVehicleType(type)).toBe(expected);
        // The icon follows the class: a motorbike only for motorcycles.
        expect(selectionIconFor(type)).toBe(key === 'motorcycle' ? 'motorbike' : 'car');
      }),
    );
    // The full rendered list, explicitly: exactly three are selectable.
    expect(RENDERED_VEHICLE_TYPES.filter((t) => isSelectableVehicleType(t))).toEqual([
      'passenger',
      'taxi',
      'motorcycle',
    ]);
  });
});
