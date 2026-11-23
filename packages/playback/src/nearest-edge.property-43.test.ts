import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RoadEdge } from './focus-targets.js';
import type { LngLat } from './height.js';
import {
  createEdgeIndex,
  NEAREST_EDGE_MAX_METERS,
  polylineDistanceMeters,
} from './nearest-edge.js';

const LON = -117.02;
const LAT = 32.52;
// A box of about 600 m, so a 15 m radius is a small share and "none within range" also occurs.
const lon = fc.double({ min: LON, max: LON + 0.006, noNaN: true, noDefaultInfinity: true });
const lat = fc.double({ min: LAT, max: LAT + 0.0055, noNaN: true, noDefaultInfinity: true });
const point: fc.Arbitrary<LngLat> = fc.tuple(lon, lat);
const road = (i: number): fc.Arbitrary<RoadEdge> =>
  fc
    .array(point, { minLength: 2, maxLength: 5 })
    .map((coords) => ({ id: `edge-${String(i).padStart(3, '0')}`, name: null, coords }));
const roads = fc
  .integer({ min: 1, max: 25 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => road(i))));

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 43: The nearest road is never farther than any other road
  it('Property 43: The nearest road is never farther than any other road, and none beyond the maximum (Validates: Requirements 27.8)', () => {
    fc.assert(
      fc.property(
        roads,
        point,
        fc.double({ min: 1, max: 400, noNaN: true, noDefaultInfinity: true }),
        (rs, p, max) => {
          const index = createEdgeIndex(rs, 40);
          const all = rs.map((r) => ({ r, d: polylineDistanceMeters(index.refLat, p, r.coords) }));
          const best = Math.min(...all.map((x) => x.d));
          const got = index.nearest(p, max);
          if (best > max) {
            expect(got).toBeNull();
            return;
          }
          expect(got).not.toBeNull();
          const found = got as NonNullable<typeof got>;
          // Never farther than any other edge, within a numeric tolerance of a micrometre.
          for (const x of all) expect(found.distanceMeters).toBeLessThanOrEqual(x.d + 1e-6);
          expect(found.distanceMeters).toBeLessThanOrEqual(max);
          // The reported distance is the real distance to the reported edge.
          const own = all.find((x) => x.r.id === found.id) as (typeof all)[number];
          expect(Math.abs(own.d - found.distanceMeters)).toBeLessThan(1e-6);
        },
      ),
    );
  });

  it('uses the 15 m default', () => {
    expect(NEAREST_EDGE_MAX_METERS).toBe(15);
  });
});
