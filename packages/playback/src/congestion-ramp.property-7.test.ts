import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { colorForValue, levelForValue, opacityForValue } from './congestion-ramp.js';
import { arbColorRamp } from './testing/arbitraries.js';
// Largest double below `x` (for "just under a breakpoint").
const below = (x: number): number => (x === 0 ? -Number.MIN_VALUE : x - Math.abs(x) * 2 ** -52);
describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 7: The congestion level scale is monotonic and exact at breakpoints
  it('Property 7: The congestion level scale is monotonic and exact at breakpoints (Validates: Requirements 5.7, 28.5)', () => {
    fc.assert(
      fc.property(
        arbColorRamp,
        fc.array(fc.double({ min: -2000, max: 2000, noNaN: true, noDefaultInfinity: true }), {
          minLength: 2,
          maxLength: 40,
        }),
        (ramp, values) => {
          const last = ramp.levels.length - 1;
          // Exact at every breakpoint: the level starts there and takes its own color and opacity.
          ramp.levels.forEach((level, i) => {
            expect(levelForValue(ramp, level.from)).toBe(i);
            expect(colorForValue(ramp, level.from)).toBe(level.color);
            expect(opacityForValue(ramp, level.from)).toBe(level.opacity);
            // Just under a breakpoint is the previous level (no interpolation), the first level
            // holds everything below its own bound.
            expect(levelForValue(ramp, below(level.from))).toBe(Math.max(0, i - 1));
          });
          // The level is non-decreasing in the value and stays inside [0, n-1].
          const sorted = [...values].sort((a, b) => a - b);
          let previous = -1;
          for (const v of sorted) {
            const level = levelForValue(ramp, v);
            if (level === undefined) throw new Error('finite value has no level');
            expect(level).toBeGreaterThanOrEqual(previous);
            expect(level).toBeGreaterThanOrEqual(0);
            expect(level).toBeLessThanOrEqual(last);
            previous = level;
          }
          // Every drawn color is one of the level colors: nothing is interpolated.
          const colors = new Set<string>(ramp.levels.map((l) => l.color));
          for (const v of values) expect(colors.has(colorForValue(ramp, v))).toBe(true);
          // Missing data never gets a level color and is the faintest.
          for (const missing of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(levelForValue(ramp, missing)).toBeUndefined();
            expect(colorForValue(ramp, missing)).toBe(ramp.noDataColor);
            expect(opacityForValue(ramp, missing)).toBe(ramp.noDataOpacity);
          }
        },
      ),
    );
  });
});
