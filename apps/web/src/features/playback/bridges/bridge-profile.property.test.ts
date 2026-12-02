// @vitest-environment node
// Feature: 3d-playback-bridges, Property B1: bridge height profile
// Validates: the bridge height profile rules (ends at their joint heights, bounded, monotonic
// approaches, eases within 80 m and within the chain, mid-span at the layer height when it fits).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DECK_METERS_PER_LEVEL,
  EASE_MAX_METERS,
  deckHeightForLayer,
  makeProfile,
  profileHeight,
} from './bridge-profile';

describe('Property B1: bridge height profile', () => {
  it('holds for any length, layer and joint heights', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 800, noNaN: true }),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 4 }),
        (length, layer, startLevel, endLevel) => {
          const nominal = deckHeightForLayer(layer);
          const start = Math.min(startLevel, layer) * DECK_METERS_PER_LEVEL;
          const end = Math.min(endLevel, layer) * DECK_METERS_PER_LEVEL;
          const p = makeProfile(length, nominal, start, end);
          const eps = 1e-6;
          expect(Math.abs(profileHeight(p, 0) - start)).toBeLessThan(eps);
          expect(Math.abs(profileHeight(p, length) - end)).toBeLessThan(eps);
          expect(p.easeStart).toBeLessThanOrEqual(EASE_MAX_METERS + eps);
          expect(p.easeEnd).toBeLessThanOrEqual(EASE_MAX_METERS + eps);
          expect(p.easeStart + p.easeEnd).toBeLessThanOrEqual(length + eps);
          expect(p.deck).toBeLessThanOrEqual(nominal + eps);
          const lo = Math.min(start, end, p.deck) - eps;
          const hi = Math.max(start, end, p.deck) + eps;
          const steps = 64;
          let prev = profileHeight(p, 0);
          for (let k = 1; k <= steps; k += 1) {
            const s = (length * k) / steps;
            const h = profileHeight(p, s);
            expect(h).toBeGreaterThanOrEqual(lo);
            expect(h).toBeLessThanOrEqual(hi);
            // Monotonic approaches: toward the deck on the first ease, away from it on the last.
            if (s <= p.easeStart) {
              expect((h - prev) * Math.sign(p.deck - start)).toBeGreaterThanOrEqual(-eps);
            }
            if (s - length / steps >= length - p.easeEnd) {
              expect((h - prev) * Math.sign(end - p.deck)).toBeGreaterThanOrEqual(-eps);
            }
            prev = h;
          }
          // A chain long enough for both eases reaches its layer height mid-span.
          const needed =
            Math.min(EASE_MAX_METERS, (Math.abs(nominal - start) * 40) / 6.5) +
            Math.min(EASE_MAX_METERS, (Math.abs(nominal - end) * 40) / 6.5);
          if (length >= needed) {
            expect(p.deck).toBe(nominal);
            expect(profileHeight(p, p.easeStart + (length - p.easeStart - p.easeEnd) / 2)).toBe(
              nominal,
            );
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
