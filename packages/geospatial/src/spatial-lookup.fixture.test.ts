// Properties 8 and 9 on the committed Zona Río reference Feature_Index (tasks 9.6, 9.7).
// Read-only consumer of fixtures/zona-rio/reference. The 100-run budget comes from vitest.setup.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FeatureIndex } from './feature-index.js';
import { ZONA_RIO_FIXTURE_DIR } from './fixtures.js';
import { localFrame } from './metric.js';
import { lookupFeature } from './spatial-lookup.js';
import { bruteForceLookup } from './testing/index.js';

const readJson = (name: string): unknown =>
  JSON.parse(readFileSync(join(ZONA_RIO_FIXTURE_DIR, 'reference', name), 'utf8'));

const index = readJson('feature-index.json') as FeatureIndex;
const idIndex = readJson('network-id-index.json') as {
  networkRevisionId: string;
  edgeIds: string[];
  junctionIds: string[];
};

const [MIN_LON, MIN_LAT, MAX_LON, MAX_LAT] = index.bboxWgs84;
const clampLon = (v: number): number => Math.min(MAX_LON, Math.max(MIN_LON, v));
const clampLat = (v: number): number => Math.min(MAX_LAT, Math.max(MIN_LAT, v));

// Vertices may lie in the margin outside bboxWgs84; clamp so every generated point is inside it.
const vertices = [
  ...index.junctions.map((j) => j.position),
  ...index.edges.flatMap((e) => [...e.coordinates]),
];

const free = fc
  .tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }))
  .map(([u, v]): [number, number] => [
    MIN_LON + u * (MAX_LON - MIN_LON),
    MIN_LAT + v * (MAX_LAT - MIN_LAT),
  ]);

const vertex = fc.nat({ max: vertices.length - 1 }).map((i): [number, number] => {
  const v = vertices[i] ?? [MIN_LON, MIN_LAT];
  return [clampLon(v[0]), clampLat(v[1])];
});

const nearVertex = fc
  .tuple(vertex, fc.integer({ min: -60, max: 60 }), fc.integer({ min: -60, max: 60 }))
  .map(([v, dLon, dLat]): [number, number] => [
    clampLon(v[0] + dLon / 100_000),
    clampLat(v[1] + dLat / 100_000),
  ]);

/** A point `tolerance` metres due north of a vertex (on the tolerance boundary of that vertex). */
const atTolerance = (tolerance: number) =>
  vertex.map((v): [number, number] => {
    const frame = localFrame(v[1]);
    return [v[0], clampLat(v[1] + tolerance / frame.metersPerDegreeLat)];
  });

const pointArbitrary = (tolerance: number) =>
  fc.oneof(free, vertex, nearVertex, atTolerance(tolerance));

describe('Feature: geospatial-persistence', () => {
  it('Property 8: Spatial_Lookup equals brute-force nearest search on the reference Feature_Index (Validates: Requirements 7.6, 7.1, 7.5)', () => {
    fc.assert(
      fc.property(
        fc
          .integer({ min: 1, max: 50 })
          .chain((tolerance) =>
            fc.tuple(
              fc.constant(tolerance),
              fc.array(pointArbitrary(tolerance), { minLength: 10, maxLength: 10 }),
            ),
          ),
        ([tolerance, points]) => {
          for (const point of points) {
            expect(lookupFeature(index, point, tolerance)).toEqual(
              bruteForceLookup(index, point, tolerance),
            );
          }
        },
      ),
    );
  });

  it('Property 9: every lookup result exists in the same network revision (Validates: Requirements 7.7, 7.2)', () => {
    expect(idIndex.networkRevisionId).toBe(index.networkRevisionId);
    const edgeIds = new Set(idIndex.edgeIds);
    const junctionIds = new Set(idIndex.junctionIds);
    const edgesById = new Map(index.edges.map((e) => [e.edgeId, e]));
    const junctionsById = new Map(index.junctions.map((j) => [j.junctionId, j]));
    let nonNull = 0;

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        fc.array(fc.oneof(free, vertex, nearVertex), { minLength: 5, maxLength: 10 }),
        (tolerance, points) => {
          for (const point of points) {
            const result = lookupFeature(index, point, tolerance);
            expect(result.ok).toBe(true);
            if (!result.ok || result.match === null) continue;
            nonNull += 1;
            const match = result.match;
            expect(match.networkRevisionId).toBe(index.networkRevisionId);
            if (match.kind === 'edge') {
              expect(edgeIds.has(match.edgeId)).toBe(true);
              const entry = edgesById.get(match.edgeId);
              expect(entry).toBeDefined();
              expect(match.geometry).toEqual({
                type: 'LineString',
                coordinates: entry?.coordinates,
              });
            } else {
              expect(junctionIds.has(match.junctionId)).toBe(true);
              const entry = junctionsById.get(match.junctionId);
              expect(entry).toBeDefined();
              expect(match.geometry).toEqual({ type: 'Point', coordinates: entry?.position });
            }
          }
        },
      ),
    );
    // Guard against a vacuous pass: the generators must hit features.
    expect(nonNull).toBeGreaterThan(0);
  });
});
