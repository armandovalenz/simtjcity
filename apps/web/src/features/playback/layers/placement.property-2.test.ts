// @vitest-environment node
// Feature: 3d-playback, Property 2: Mercator placement round trip
// Validates: Requirements 3.4
import { bboxWgs84Arbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createPlacement, localToLngLat, lngLatToLocal, type LngLat } from './placement';

const inBox = (box: readonly [number, number, number, number]): fc.Arbitrary<LngLat> =>
  fc
    .tuple(
      fc.double({ min: box[0], max: box[2], noNaN: true }),
      fc.double({ min: box[1], max: box[3], noNaN: true }),
    )
    .map(([lng, lat]) => [lng, lat] as const);

describe('Property 2: Mercator placement round trip', () => {
  it('localToLngLat(lngLatToLocal(x)) is within 1e-9 degrees of x', () => {
    fc.assert(
      fc.property(
        bboxWgs84Arbitrary.chain((box) => fc.tuple(inBox(box), inBox(box))),
        ([point, origin]) => {
          const placement = createPlacement(origin);
          const local = new Float64Array(3);
          lngLatToLocal(placement, point, 0, local);
          const [lng, lat] = localToLngLat(placement, local);
          expect(Math.abs(lng - point[0])).toBeLessThanOrEqual(1e-9);
          expect(Math.abs(lat - point[1])).toBeLessThanOrEqual(1e-9);
        },
      ),
    );
  });
});
