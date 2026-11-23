import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CARD_SMOOTH_RATE, smoothCardPosition } from './card-anchor.js';

const num = (min: number, max: number): fc.Arbitrary<number> =>
  fc.double({ min, max, noNaN: true, noDefaultInfinity: true });

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 45: Card smoothing stays between the old and the new position
  it('Property 45: Card smoothing stays between the old and the new position and is frame-rate independent (Validates: Requirements 27.10)', () => {
    fc.assert(
      fc.property(
        num(-500, 500),
        num(-500, 500),
        num(-500, 500),
        num(-500, 500),
        num(0.001, 0.1),
        fc.integer({ min: 1, max: 6 }),
        (px, py, tx, ty, dt, parts) => {
          const prev = { x: px, y: py };
          const target = { x: tx, y: ty };
          const next = smoothCardPosition(prev, target, dt, false);
          const within = (v: number, a: number, b: number): boolean =>
            v >= Math.min(a, b) - 1e-9 && v <= Math.max(a, b) + 1e-9;
          expect(within(next.x, px, tx)).toBe(true);
          expect(within(next.y, py, ty)).toBe(true);
          // dt = 0 keeps the position; Reduced_Motion and a first placement take the target.
          expect(smoothCardPosition(prev, target, 0, false)).toEqual(prev);
          expect(smoothCardPosition(prev, target, dt, true)).toEqual(target);
          expect(smoothCardPosition(null, target, dt, false)).toEqual(target);
          // Splitting dt into equal parts reaches the same position (to rounding).
          let split = prev;
          for (let i = 0; i < parts; i += 1) {
            split = smoothCardPosition(split, target, dt / parts, false, CARD_SMOOTH_RATE);
          }
          expect(Math.abs(split.x - next.x)).toBeLessThan(1e-6);
          expect(Math.abs(split.y - next.y)).toBeLessThan(1e-6);
        },
      ),
    );
  });
});
