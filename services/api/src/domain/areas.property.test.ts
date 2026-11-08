import fc from 'fast-check';
import type { Polygon } from '@simtj/contracts';
import { geodesicAreaKm2, validateStudyAreaBox } from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';
import { FakeParams } from '../adapters/memory/index.js';
import { checkCreateAreaBoundary, getFixtureBoundary } from './areas.js';
import { FIXTURE_BOUNDARY } from './fixture-boundary.js';

const GUARDED = new Set(['NOT_A_BOX', 'OUTSIDE_FIXTURE_BOUNDARY', 'AREA_TOO_LARGE']);
const [W, S, E, N] = [-117.025, 32.52, -117.01, 32.53] as const;

const ring = (w: number, s: number, e: number, n: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ],
  ],
});

/** Largest east edge in (w, hi] whose box has area <= km2, found by bisection. */
function eastForArea(w: number, s: number, n: number, km2: number): number {
  let lo = w;
  let hi = w + 0.5;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (geodesicAreaKm2(ring(w, s, mid, n)) <= km2) lo = mid;
    else hi = mid;
  }
  return lo;
}

const lon = fc.double({ min: W - 0.01, max: E + 0.01, noNaN: true });
const lat = fc.double({ min: S - 0.01, max: N + 0.01, noNaN: true });

/** Boxes anywhere near the Fixture_Boundary, in both ring orientations. */
const nearBox = fc
  .tuple(lon, lat, lon, lat, fc.boolean())
  .filter(([a, b, c, d]) => a !== c && b !== d)
  .map(([a, b, c, d, reversed]): Polygon => {
    const box = ring(Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d));
    return reversed
      ? { type: 'Polygon', coordinates: [[...(box.coordinates[0] ?? [])].reverse()] }
      : box;
  });

/** Boxes crossing each Fixture_Boundary side. */
const crossing = fc
  .tuple(fc.constantFrom('W', 'E', 'S', 'N'), fc.double({ min: 0.0001, max: 0.005, noNaN: true }))
  .map(([side, d]): Polygon => {
    const [w, s, e, n] = [-117.02, 32.522, -117.015, 32.527];
    if (side === 'W') return ring(W - d, s, e, n);
    if (side === 'E') return ring(w, s, E + d, n);
    if (side === 'S') return ring(w, S - d, e, n);
    return ring(w, s, e, N + d);
  });

/** Boxes with area just below, equal to (to the bisection limit) and just above the cap. */
const atCap = fc
  .tuple(
    fc.double({ min: 0.1, max: 4, noNaN: true }),
    fc.constantFrom(-1, 0, 1),
    fc.double({ min: -117.025, max: -117.024, noNaN: true }),
  )
  .map(([cap, where, w]) => {
    const e = eastForArea(w, 32.52, 32.53, cap);
    const eastOf = where === 0 ? e : where < 0 ? e - 1e-7 : e + 1e-7;
    return { cap, polygon: ring(w, 32.52, eastOf, 32.53) };
  });

const polygons = fc.oneof(nearBox, crossing);
const cap = fc.double({ min: 0.1, max: 10, noNaN: true });

async function response(max: number) {
  const params = new FakeParams();
  params.set('maxStudyAreaKm2', max);
  return getFixtureBoundary(params);
}

describe('Area_Service boundary check', () => {
  // Property 3: The Area_Service boundary check equals the exported checks applied to the fixture-boundary response
  // Validates: Requirements 1.16, 1.2, 1.3, 1.13, 1.14
  it('Property 3: checkCreateAreaBoundary equals validateStudyAreaBox on the fixture-boundary response (Validates: Requirements 1.16, 1.2, 1.3, 1.13, 1.14)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.record({ polygon: polygons, max: cap }),
          atCap.map(({ cap: max, polygon }) => ({ polygon, max })),
        ),
        async ({ polygon, max }) => {
          const r = await response(max);
          expect(r.areaMethod).toBe('WGS84_ELLIPSOID_GEODESIC');
          expect(r.fixtureBoundary).toEqual(FIXTURE_BOUNDARY);
          const actual = checkCreateAreaBoundary(polygon, FIXTURE_BOUNDARY, max)
            .filter((e) => e.path === '/boundary' && GUARDED.has(e.code))
            .map((e) => e.code)
            .sort();
          const expected = [
            ...validateStudyAreaBox(polygon, r.fixtureBoundary, r.maxStudyAreaKm2).codes,
          ].sort();
          expect(r.maxStudyAreaKm2).toBe(max);
          expect(actual).toEqual(expected);
        },
      ),
    );
  });
});
