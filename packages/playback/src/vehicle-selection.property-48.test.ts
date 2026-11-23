import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SELECTION_TEXT_INTERVAL_MS, speedDisplay, textUpdateDue } from './vehicle-selection.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 48: The card shows consistent speeds in m/s and km/h, and its text is throttled
  it('Property 48: The card shows consistent speeds in m/s and km/h, and its text is throttled (Validates: Requirements 27.7, 27.10)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -50, max: 80, noNaN: true }),
        fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 2000, noNaN: true, noDefaultInfinity: true }),
        (mps, last, elapsed) => {
          const d = speedDisplay(mps);
          expect(d.mps).toBeGreaterThanOrEqual(0);
          expect(d.kmh).toBeGreaterThanOrEqual(0);
          // km/h is 3.6 x m/s, to the rounding of one decimal on each.
          expect(Math.abs(d.kmh - d.mps * 3.6)).toBeLessThanOrEqual(0.2);
          if (mps > 0 && mps < 80) expect(Math.abs(d.mps - mps)).toBeLessThanOrEqual(0.05 + 1e-9);
          // At most one text update per interval (4 Hz), and the first one is always due.
          expect(textUpdateDue(null, last)).toBe(true);
          expect(textUpdateDue(last, last + elapsed)).toBe(elapsed >= SELECTION_TEXT_INTERVAL_MS);
        },
      ),
    );
    expect(speedDisplay(Number.NaN)).toEqual({ mps: 0, kmh: 0 });
    expect(speedDisplay(10)).toEqual({ mps: 10, kmh: 36 });
  });
});
