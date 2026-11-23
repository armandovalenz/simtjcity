import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { groupKeyFor } from './grouper.js';
import {
  brightenRgb,
  cursorFor,
  effectiveHoverId,
  HOVER_BRIGHTEN_LIGHTNESS,
  HOVER_RING_INNER_RATIO,
  HOVER_RING_OPACITY,
  hoverHitFor,
  lightnessOf,
  type HoverHit,
} from './vehicle-hover.js';
import { isSelectableVehicleType } from './vehicle-selection.js';
import { SELECTION_RING_INNER_RATIO, SELECTION_RING_OPACITY } from './selection-ring.js';
const hit: fc.Arbitrary<HoverHit> = fc.constantFrom('selectable', 'unselectable', 'none');
const unit = fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true });
describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 51: The cursor and the hovered vehicle follow what a click would do
  it('Property 51: The cursor and the hovered vehicle follow what a click would do (Validates: Requirements 29.4)', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constantFrom('passenger', 'taxi', 'motorcycle', 'bus', 'truck', 'x'),
          fc.string(),
        ),
        hit,
        fc.boolean(),
        fc.option(fc.string(), { nil: null }),
        fc.option(fc.string(), { nil: null }),
        (type, h, interacting, picked, selected) => {
          // The hit is selectable exactly when a click would select.
          expect(hoverHitFor(type) === 'selectable').toBe(isSelectableVehicleType(type));
          expect(hoverHitFor(null)).toBe('none');
          // The cursor is the map's own while interacting and over nothing.
          if (interacting || h === 'none') expect(cursorFor(h, interacting)).toBe('');
          else expect(cursorFor(h, interacting)).toBe(h === 'selectable' ? 'pointer' : 'default');
          // Hover is drawn only for a selectable pick that is not the selected vehicle.
          const id = effectiveHoverId(h, picked, selected);
          if (id !== null) {
            expect(h).toBe('selectable');
            expect(id).toBe(picked);
            expect(id).not.toBe(selected);
          } else {
            expect(h !== 'selectable' || picked === null || picked === selected).toBe(true);
          }
        },
      ),
    );
    expect(groupKeyFor('bus')).toBe('bus');
  });
  // Feature: 3d-playback, Property 52: Hover brightens a colour without darkening it or leaving the range
  it('Property 52: Hover brightens a colour without darkening it or leaving the range (Validates: Requirements 29.4)', () => {
    fc.assert(
      fc.property(unit, unit, unit, (r, g, b) => {
        const out = brightenRgb([r, g, b]);
        for (const c of out) {
          expect(c).toBeGreaterThanOrEqual(-1e-9);
          expect(c).toBeLessThanOrEqual(1 + 1e-9);
        }
        const before = lightnessOf([r, g, b]);
        const after = lightnessOf(out);
        expect(after).toBeGreaterThanOrEqual(before - 1e-9);
        expect(after).toBeCloseTo(Math.min(1, before + HOVER_BRIGHTEN_LIGHTNESS), 6);
      }),
    );
  });
  it('keeps the hover ring fainter and thinner than the selection ring', () => {
    expect(HOVER_RING_OPACITY).toBeLessThan(SELECTION_RING_OPACITY);
    expect(HOVER_RING_INNER_RATIO).toBeGreaterThan(SELECTION_RING_INNER_RATIO);
  });
  it('maps the documented cursors', () => {
    expect(cursorFor('selectable', false)).toBe('pointer');
    expect(cursorFor('unselectable', false)).toBe('default');
    expect(cursorFor('selectable', true)).toBe('');
  });
});
