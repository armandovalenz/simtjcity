import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeChunk, normalizeHeading } from './decoder.js';
import { interpolateHeading } from './interpolator.js';
import { arbHeadingAnyTurn } from './testing/arbitraries.js';

/** Angular distance between two headings, in [0, 180]. */
const arc = (a: number, b: number): number => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 11: Headings normalize and interpolate along the shorter arc
  it('Property 11: Headings normalize and interpolate along the shorter arc (Validates: Requirements 3.6, 4.7)', () => {
    fc.assert(
      fc.property(
        arbHeadingAnyTurn,
        arbHeadingAnyTurn,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 0, max: 359 }),
        fc.integer({ min: -5, max: 5 }),
        (h0, h1, f, whole, turns) => {
          const n = normalizeHeading(h0);
          expect(n).toBeGreaterThanOrEqual(0);
          expect(n).toBeLessThan(360);
          expect(Object.is(n, -0)).toBe(false);

          const r = interpolateHeading(normalizeHeading(h0), normalizeHeading(h1), f);
          expect(r).toBeGreaterThanOrEqual(0);
          expect(r).toBeLessThan(360);
          const a0 = normalizeHeading(h0);
          const a1 = normalizeHeading(h1);
          // The result lies on the shorter arc between the two headings.
          const span = arc(a0, a1);
          expect(arc(a0, r) + arc(r, a1)).toBeCloseTo(span, 6);
          expect(arc(a0, r)).toBeLessThanOrEqual(span + 1e-9);

          // The decoder normalizes a heading shifted by whole turns to the same value.
          const decoded = decodeChunk(
            {
              schemaVersion: CURRENT_SCHEMA_VERSION.TrajectoryChunk,
              runId: 'run-a',
              chunkIndex: 1,
              startSimTimeSeconds: 0,
              endSimTimeSeconds: 10,
              sampleIntervalSeconds: 1,
              vehicles: [
                {
                  vehicleId: 'v',
                  vehicleType: 'bus',
                  frames: [[0, -117, 32.5, 1, whole + 360 * turns]],
                },
              ],
            },
            'run-a',
          );
          expect(decoded.ok && decoded.chunk.tracks[0]?.headingDeg[0]).toBe(whole);
        },
      ),
    );
  });
});
