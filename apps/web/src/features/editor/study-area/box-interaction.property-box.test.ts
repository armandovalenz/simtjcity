import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boxAreaKm2, type Dir } from './box-draft';
import {
  EMPTY_BOX_STATE,
  HANDLES,
  isInsideFixture,
  reduceBox,
  type BoxEvent,
  type BoxState,
} from './box-interaction';
import { testBounds } from './testing';
const base = testBounds(4);
const f = base.fixture;
// Pointers range 50 percent past the Zona Río rectangle on every side, so clamping is exercised.
const lon = fc.double({
  min: f.west - (f.east - f.west) / 2,
  max: f.east + (f.east - f.west) / 2,
  noNaN: true,
});
const lat = fc.double({
  min: f.south - (f.north - f.south) / 2,
  max: f.north + (f.north - f.south) / 2,
  noNaN: true,
});
const point = fc.tuple(lon, lat);
const dir = fc.constantFrom<Dir[]>('left', 'right', 'up', 'down');
const drawGesture = fc
  .tuple(point, fc.array(point, { minLength: 1, maxLength: 6 }), fc.boolean())
  .map(([start, moves, escape]): BoxEvent[] => [
    { type: 'drawStart', at: start },
    ...moves.map((at): BoxEvent => ({ type: 'drawMove', at })),
    { type: escape ? 'cancel' : 'dragEnd' },
  ]);
const handleGesture = fc
  .tuple(fc.constantFrom(...HANDLES), point, fc.array(point, { minLength: 1, maxLength: 5 }))
  .map(([handle, start, moves]): BoxEvent[] => [
    { type: 'handleStart', handle, at: start },
    ...moves.map((at): BoxEvent => ({ type: 'dragMove', at })),
    { type: 'dragEnd' },
  ]);
const moveGesture = fc
  .tuple(point, fc.array(point, { minLength: 1, maxLength: 5 }))
  .map(([start, moves]): BoxEvent[] => [
    { type: 'moveStart', at: start },
    ...moves.map((at): BoxEvent => ({ type: 'dragMove', at })),
    { type: 'dragEnd' },
  ]);
const keyGesture = fc
  .tuple(fc.constantFrom('nudge', 'resize'), dir, fc.boolean())
  .map(([type, d, large]): BoxEvent[] => [{ type, dir: d, large }]);
const pointerGesture: fc.Arbitrary<readonly BoxEvent[]> = fc.oneof(
  drawGesture,
  handleGesture,
  moveGesture,
  keyGesture,
  fc.constant<BoxEvent[]>([{ type: 'useWholeArea' }]),
  fc.constant<BoxEvent[]>([{ type: 'undo' }]),
);
const sequence = fc.array(pointerGesture, { minLength: 1, maxLength: 8 }).map((g) => g.flat());
// Caps from far below to the 4 km² of the product, so the cap rule is exercised as well.
const cap = fc.double({ min: 0.05, max: 4, noNaN: true });
function replay(events: readonly BoxEvent[], maxKm2: number, onStep?: (s: BoxState) => void) {
  const bounds = testBounds(maxKm2);
  let state = EMPTY_BOX_STATE;
  for (const e of events) {
    state = reduceBox(state, e, bounds);
    onStep?.(state);
  }
  return state;
}
// Feature: scenario-setup-ux, Property: drawn box always valid and deterministic
describe('Feature: scenario-setup-ux', () => {
  it('Property: drawn box always valid and deterministic (Validates: Requirements 13.20)', () => {
    let boxesChecked = 0;
    let capped = 0;
    fc.assert(
      fc.property(sequence, cap, (events, maxKm2) => {
        const bounds = testBounds(maxKm2);
        const final = replay(events, maxKm2, (s) => {
          const b = s.box;
          if (s.note === 'cappedAtMax') capped += 1;
          if (b === null) return;
          boxesChecked += 1;
          // axis-aligned with west of east and south of north
          expect(b.west).toBeLessThan(b.east);
          expect(b.south).toBeLessThan(b.north);
          // inside the Zona Río rectangle
          expect(isInsideFixture(b, bounds)).toBe(true);
          // area at most the cap, by the geodesic function the server uses
          expect(boxAreaKm2(b)).toBeLessThanOrEqual(maxKm2);
        });
        // replay equal
        expect(replay(events, maxKm2)).toEqual(final);
      }),
    );
    // The generators must reach real boxes and the cap rule, or the property proves nothing.
    expect(boxesChecked).toBeGreaterThan(100);
    expect(capped).toBeGreaterThan(0);
  });
});
