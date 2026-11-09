import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cellRange } from './feature-index.js';
import { lookupFeature } from './spatial-lookup.js';
import {
  bruteForceLookup,
  buildFeatureIndex,
  featureIndexArbitrary,
  lookupPointArbitrary,
} from './testing/index.js';

const BBOX: [number, number, number, number] = [-117, 32.5, -116.99, 32.51];
const small = buildFeatureIndex(
  'net-small',
  [
    {
      edgeId: 'edge-a',
      allowsVehicles: true,
      coordinates: [
        [-116.998, 32.505],
        [-116.994, 32.505],
      ],
    },
  ],
  [{ junctionId: 'junction-a', position: [-116.998, 32.505] }],
  BBOX,
);

describe('cellRange', () => {
  const grid = { originLon: 0, originLat: 0, cellLonDeg: 1, cellLatDeg: 1, cols: 4, rows: 3 };
  it('clamps to the grid', () => {
    expect(cellRange(grid, [-5, -5, 100, 100])).toEqual({
      colMin: 0,
      colMax: 3,
      rowMin: 0,
      rowMax: 2,
    });
  });
  it('returns the single cell for an interior point', () => {
    expect(cellRange(grid, [1.5, 2.5, 1.5, 2.5])).toEqual({
      colMin: 1,
      colMax: 1,
      rowMin: 2,
      rowMax: 2,
    });
  });
  it('returns null outside the grid or for non-finite input', () => {
    expect(cellRange(grid, [10, 0, 11, 1])).toBeNull();
    expect(cellRange(grid, [Number.NaN, 0, 1, 1])).toBeNull();
  });
});

describe('lookupFeature', () => {
  it('prefers a junction over an edge and carries revision and geometry', () => {
    const r = lookupFeature(small, [-116.998, 32.505]);
    expect(r).toMatchObject({
      ok: true,
      match: { kind: 'junction', junctionId: 'junction-a', networkRevisionId: 'net-small' },
    });
  });
  it('matches an edge away from the junction', () => {
    const r = lookupFeature(small, [-116.996, 32.50501]);
    expect(r).toMatchObject({ ok: true, match: { kind: 'edge', edgeId: 'edge-a' } });
  });
  it('returns null match when nothing is in tolerance', () => {
    expect(lookupFeature(small, [-116.991, 32.509])).toEqual({ ok: true, match: null });
  });
});

// Requirement-tagged unit tests (task 3.2). Metres per degree of latitude is about 111,000 here,
// so 0.00009 degrees is roughly 10 m.
describe('lookupFeature unit tests (task 3.2)', () => {
  const TEN_METRES_NORTH_OF_EDGE: [number, number] = [-116.996, 32.505 + 0.00009];

  it('Validates 7.1: a point on a junction returns that junction at distance 0 with its geometry', () => {
    expect(lookupFeature(small, [-116.998, 32.505])).toEqual({
      ok: true,
      match: {
        kind: 'junction',
        junctionId: 'junction-a',
        networkRevisionId: 'net-small',
        geometry: { type: 'Point', coordinates: [-116.998, 32.505] },
        distanceMeters: 0,
      },
    });
  });

  it('Validates 7.1: a point on an edge returns that edge with its full geometry', () => {
    const r = lookupFeature(small, [-116.996, 32.505]);
    expect(r).toEqual({
      ok: true,
      match: {
        kind: 'edge',
        edgeId: 'edge-a',
        networkRevisionId: 'net-small',
        geometry: {
          type: 'LineString',
          coordinates: [
            [-116.998, 32.505],
            [-116.994, 32.505],
          ],
        },
        distanceMeters: 0,
      },
    });
  });

  it('Validates 7.1: the default tolerance is 15 m (10 m away matches, with no tolerance argument)', () => {
    expect(lookupFeature(small, TEN_METRES_NORTH_OF_EDGE)).toMatchObject({
      ok: true,
      match: { kind: 'edge', edgeId: 'edge-a' },
    });
  });

  it('Validates 7.1: a point at exactly the tolerance matches; just under the tolerance does not', () => {
    const probe = lookupFeature(small, TEN_METRES_NORTH_OF_EDGE, 50);
    expect(probe.ok).toBe(true);
    const match = probe.ok ? probe.match : null;
    expect(match).not.toBeNull();
    const d = match?.distanceMeters ?? Number.NaN;
    expect(d).toBeGreaterThanOrEqual(1);
    expect(d).toBeLessThan(50);

    // Tolerance equal to the measured distance: inclusive.
    expect(lookupFeature(small, TEN_METRES_NORTH_OF_EDGE, d)).toMatchObject({
      ok: true,
      match: { kind: 'edge', edgeId: 'edge-a', distanceMeters: d },
    });
    // The smallest tolerance below that distance excludes it.
    expect(lookupFeature(small, TEN_METRES_NORTH_OF_EDGE, d - 1e-6)).toEqual({
      ok: true,
      match: null,
    });
  });

  it('Validates 7.1: a point outside every feature returns match null, not an error', () => {
    expect(lookupFeature(small, [-116.991, 32.509])).toEqual({ ok: true, match: null });
    expect(lookupFeature(small, [-116.991, 32.509], 50)).toEqual({ ok: true, match: null });
  });

  it('Validates 7.3: tolerance 0.5 is rejected at /toleranceMeters', () => {
    expect(lookupFeature(small, [-116.998, 32.505], 0.5)).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      path: '/toleranceMeters',
    });
  });

  it('Validates 7.3: tolerance 51 is rejected at /toleranceMeters', () => {
    expect(lookupFeature(small, [-116.998, 32.505], 51)).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      path: '/toleranceMeters',
    });
  });

  it('Validates 7.3: the tolerance bounds 1 and 50 are accepted', () => {
    expect(lookupFeature(small, [-116.998, 32.505], 1).ok).toBe(true);
    expect(lookupFeature(small, [-116.998, 32.505], 50).ok).toBe(true);
  });

  it('Validates 7.3: a non-finite tolerance is rejected at /toleranceMeters', () => {
    for (const t of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(lookupFeature(small, [-116.998, 32.505], t)).toMatchObject({
        ok: false,
        path: '/toleranceMeters',
      });
    }
  });

  it('Validates 7.4: a NaN point is rejected at /point', () => {
    expect(lookupFeature(small, [Number.NaN, 32.505])).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      path: '/point',
    });
    expect(lookupFeature(small, [-116.998, Number.NaN])).toMatchObject({
      ok: false,
      path: '/point',
    });
  });

  it('Validates 7.4: a point outside bboxWgs84 is rejected at /point', () => {
    expect(lookupFeature(small, [-100, 32.505])).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      path: '/point',
    });
    expect(lookupFeature(small, [-116.998, 33])).toMatchObject({ ok: false, path: '/point' });
  });

  it('Validates 7.4: swapped [lat, lon] order is rejected at /point', () => {
    expect(lookupFeature(small, [32.505, -116.998])).toMatchObject({ ok: false, path: '/point' });
  });

  it('Validates 7.3, 7.4: with both inputs invalid, the tolerance is reported first', () => {
    expect(lookupFeature(small, [Number.NaN, 32.505], 51)).toMatchObject({
      ok: false,
      path: '/toleranceMeters',
    });
  });
});

describe('Property 8: Spatial_Lookup equals brute-force nearest search', () => {
  // Validates: Requirements 7.1, 7.5 (synthetic indexes; the reference-network run is task 9.6)
  it('matches bruteForceLookup on synthetic indexes', () => {
    fc.assert(
      fc.property(
        featureIndexArbitrary.chain((index) =>
          fc.tuple(
            fc.constant(index),
            fc.array(lookupPointArbitrary(index), { minLength: 5, maxLength: 10 }),
            fc.integer({ min: 1, max: 50 }),
          ),
        ),
        ([index, points, tolerance]) => {
          for (const point of points) {
            expect(lookupFeature(index, point, tolerance)).toEqual(
              bruteForceLookup(index, point, tolerance),
            );
          }
        },
      ),
    );
  });
});
