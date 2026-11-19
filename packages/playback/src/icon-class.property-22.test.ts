import fc from 'fast-check';
import { RENDERED_VEHICLE_TYPES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { countByIconClass, ICON_CLASSES, iconClassFor, legendEntries } from './icon-class.js';

const arbType = fc.oneof(
  fc.constantFrom<string>(...RENDERED_VEHICLE_TYPES),
  fc.stringMatching(/^[a-z][a-z0-9_]{0,31}$/),
);

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 22: Icon classes partition vehicle types and the legend lists only what is present
  it('Property 22: Icon classes partition vehicle types and the legend lists only what is present (Validates: Requirements 17.1, 17.13, 17.14, 17.2, 17.10, 17.12)', () => {
    fc.assert(
      fc.property(fc.array(arbType, { maxLength: 200 }), (types) => {
        // Every type has exactly one class, and it is one of the four.
        for (const t of types) {
          expect((ICON_CLASSES as readonly string[]).includes(iconClassFor(t))).toBe(true);
        }
        const counts = countByIconClass(types);
        // The partition: the counts sum to the number of vehicles.
        let sum = 0;
        for (const c of ICON_CLASSES) sum += counts.get(c) ?? 0;
        expect(sum).toBe(types.length);
        // The legend lists exactly the classes with a positive count, in class order.
        const legend = legendEntries(counts);
        const present = ICON_CLASSES.filter((c) => types.some((t) => iconClassFor(t) === c));
        expect(legend.map((e) => e.iconClass)).toEqual(present);
        for (const e of legend) {
          expect(e.count).toBeGreaterThan(0);
          expect(e.count).toBe(types.filter((t) => iconClassFor(t) === e.iconClass).length);
        }
        // No motorcycle member exists in the legend.
        expect(legend.map((e) => e.iconClass as string)).not.toContain('motorcycle');
      }),
    );
  });
});
