import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { colorForValue, rampPosition } from './congestion-ramp.js';
import { arbColorRamp } from './testing/arbitraries.js';

const channel = (hex: string, k: 0 | 1 | 2): number =>
  Number.parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16);

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 7: The congestion ramp is monotonic and exact at breakpoints
  it('Property 7: The congestion ramp is monotonic and exact at breakpoints (Validates: Requirements 5.7)', () => {
    fc.assert(
      fc.property(
        arbColorRamp,
        fc.array(fc.double({ min: -2000, max: 2000, noNaN: true, noDefaultInfinity: true }), {
          minLength: 2,
          maxLength: 40,
        }),
        (ramp, values) => {
          // Exact at every breakpoint.
          for (const stop of ramp.stops) expect(colorForValue(ramp, stop.value)).toBe(stop.color);
          // The position is non-decreasing in the value and stays inside [0, n-1].
          const sorted = [...values].sort((a, b) => a - b);
          let previous = -1;
          for (const v of sorted) {
            const p = rampPosition(ramp, v);
            expect(p).toBeGreaterThanOrEqual(previous);
            expect(p).toBeGreaterThanOrEqual(0);
            expect(p).toBeLessThanOrEqual(ramp.stops.length - 1);
            previous = p;
          }
          // Every channel of an interpolated color lies between its two stops' channels.
          for (const v of values) {
            const p = rampPosition(ramp, v);
            const lo = ramp.stops[Math.floor(p)];
            const hi = ramp.stops[Math.min(ramp.stops.length - 1, Math.ceil(p))];
            if (lo === undefined || hi === undefined) throw new Error('missing stop');
            const color = colorForValue(ramp, v);
            for (const k of [0, 1, 2] as const) {
              const c = channel(color, k);
              expect(c).toBeGreaterThanOrEqual(
                Math.min(channel(lo.color, k), channel(hi.color, k)),
              );
              expect(c).toBeLessThanOrEqual(Math.max(channel(lo.color, k), channel(hi.color, k)));
            }
          }
          // Missing data never gets a ramp color.
          expect(colorForValue(ramp, undefined)).toBe(ramp.noDataColor);
          expect(colorForValue(ramp, Number.NaN)).toBe(ramp.noDataColor);
        },
      ),
    );
  });
});
