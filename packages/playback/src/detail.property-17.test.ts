import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FPS_FALLBACK_THRESHOLD } from './constants.js';
import { decideVisibleCount, selectShownVehicles } from './detail.js';
import { arbFrameTimeWindow } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 17: The reduced vehicle count is bounded and stable
  it('Property 17: The reduced vehicle count is bounded and stable (Validates: Requirements 6.5)', () => {
    fc.assert(
      fc.property(
        arbFrameTimeWindow,
        fc.integer({ min: 0, max: 2000 }),
        fc.integer({ min: 0, max: 2000 }),
        fc.uniqueArray(fc.stringMatching(/^[a-z0-9]{1,8}$/), { maxLength: 60 }),
        fc.nat({ max: 80 }),
        fc.nat({ max: 80 }),
        (frameTimesMs, a, b, ids, n, m) => {
          const total = Math.max(a, b);
          const shown = Math.min(a, b);
          const count = decideVisibleCount({ frameTimesMs, shown, total });
          // Always an integer in [0, total].
          expect(Number.isInteger(count)).toBe(true);
          expect(count).toBeGreaterThanOrEqual(0);
          expect(count).toBeLessThanOrEqual(total);
          // Pure: the same input gives the same count.
          expect(decideVisibleCount({ frameTimesMs, shown, total })).toBe(count);
          // A reduction never drops under min(total, 25) unless it keeps `shown`, and never grows past `shown`
          // except by the recovery step or up to that floor.
          const latest = frameTimesMs[frameTimesMs.length - 1] as number;
          const inWindow = frameTimesMs.filter((t) => t >= latest - 5000);
          const span = latest - (inWindow[0] as number);
          if (
            inWindow.length >= 2 &&
            span > 0 &&
            ((inWindow.length - 1) * 1000) / span < FPS_FALLBACK_THRESHOLD
          ) {
            expect(count).toBeLessThanOrEqual(Math.max(shown, Math.min(total, 25)));
            expect(count).toBeGreaterThanOrEqual(Math.min(total, 25));
          }

          // The shown subset is stable: nested for growing n, independent of input order.
          const small = selectShownVehicles(ids, Math.min(n, m));
          const large = selectShownVehicles(ids, Math.max(n, m));
          expect(small.size).toBe(Math.min(Math.min(n, m), ids.length));
          for (const id of small) expect(large.has(id)).toBe(true);
          expect(selectShownVehicles([...ids].reverse(), Math.max(n, m))).toEqual(large);
          for (const id of large) expect(ids).toContain(id);
        },
      ),
    );
  });
});
