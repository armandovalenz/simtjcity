import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONGESTION_RAMP,
  colorForValue,
  levelForValue,
  opacityForValue,
  relativeLuminance,
} from './congestion-ramp.js';
const finite = fc.double({ min: -1000, max: 5000, noNaN: true, noDefaultInfinity: true });
describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 49: The default traffic levels are ordered, exact at 2, 10 and 25, and quiet
  it('Property 49: The default traffic levels are ordered, exact at their boundaries and semi-transparent (Validates: Requirements 28.2, 28.3, 28.5)', () => {
    const ramp = DEFAULT_CONGESTION_RAMP;
    // Boundaries 2, 10 and 25 % belong to the higher level; just under them to the lower one.
    expect(ramp.levels.map((l) => l.from)).toEqual([0, 2, 10, 25]);
    expect([1.999, 2, 9.999, 10, 24.999, 25].map((v) => levelForValue(ramp, v))).toEqual([
      0, 1, 1, 2, 2, 3,
    ]);
    fc.assert(
      fc.property(finite, finite, (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const levelLo = levelForValue(ramp, lo) as number;
        const levelHi = levelForValue(ramp, hi) as number;
        // Level monotonic in the value.
        expect(levelLo).toBeLessThanOrEqual(levelHi);
        // The color and opacity are the level's own.
        expect(colorForValue(ramp, hi)).toBe(ramp.levels[levelHi]?.color);
        expect(opacityForValue(ramp, hi)).toBe(ramp.levels[levelHi]?.opacity);
        // A higher level is never lighter (luminance strictly decreases with the level), so the
        // order survives red/green color-vision deficiencies.
        expect(relativeLuminance(colorForValue(ramp, lo))).toBeGreaterThanOrEqual(
          relativeLuminance(colorForValue(ramp, hi)),
        );
        // Every drawn opacity is below 1, and "No data" is fainter than every level.
        expect(opacityForValue(ramp, hi)).toBeLessThan(1);
        expect(opacityForValue(ramp, undefined)).toBeLessThan(opacityForValue(ramp, hi));
      }),
    );
  });
});
