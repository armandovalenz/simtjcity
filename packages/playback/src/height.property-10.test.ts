import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { placeHeights, type LngLat } from './height.js';
import { arbLat, arbLon } from './testing/arbitraries.js';

const arbPositions = fc.array(fc.tuple(arbLon, arbLat), { maxLength: 60 });

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 10: Height_Placement scales samples once, in order
  it('Property 10: Height_Placement scales samples once, in order (Validates: Requirements 14.20)', () => {
    fc.assert(
      fc.property(
        arbPositions,
        fc.double({ min: 0, max: 10, noNaN: true, noDefaultInfinity: true }),
        fc.boolean(),
        fc.array(
          fc.option(fc.double({ min: -500, max: 5000, noNaN: true, noDefaultInfinity: true }), {
            nil: undefined,
          }),
          { minLength: 60, maxLength: 60 },
        ),
        (positions, exaggeration, terrainOn, samples) => {
          const calls: LngLat[] = [];
          const sampler = (p: LngLat): number | undefined => {
            calls.push(p);
            return samples[calls.length - 1];
          };
          const placed = placeHeights(sampler, exaggeration, terrainOn, positions);
          expect(placed).toHaveLength(positions.length);
          if (!terrainOn) {
            // Terrain off: all zero and the sampler is never called (14.11).
            expect(placed.every((h) => h === 0)).toBe(true);
            expect(calls).toHaveLength(0);
            return;
          }
          // Terrain on: one call per position, in input order, scaled exactly once.
          expect(calls).toEqual(positions);
          placed.forEach((h, i) => {
            const sample = samples[i];
            expect(h).toBe(sample === undefined ? undefined : sample * exaggeration);
          });
        },
      ),
    );
  });
});
