// Property tests for transit-import. There is no transit-import spec yet, so each property is
// labeled "Validates: transit-import slice 1" with the criterion it checks; fold these into a
// spec's Correctness Properties numbering when one exists.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  coveredCells,
  insideBounds,
  normalizeOverpass,
  processOverpass,
  validateCandidates,
  type BBox,
  type OverpassElement,
  type OverpassResponse,
  type RouteCandidate,
} from './index.js';

const AT = '2026-11-08T00:00:00.000Z';
const BOUNDS: BBox = [-117.1, 32.45, -117.0, 32.55];
const LATTICE = 100_000;
// 1e-5 degree lattice (about 1 m), a bit wider than BOUNDS so some points fall outside.
const lon = fc.integer({ min: -11_715_000, max: -11_695_000 }).map((v) => v / LATTICE);
const lat = fc.integer({ min: 3_242_000, max: 3_258_000 }).map((v) => v / LATTICE);
const point = fc.tuple(lon, lat);
type P = [number, number];

const wayMember = (ref: number, coords: P[]) => ({
  type: 'way' as const,
  ref,
  role: '',
  geometry: coords.map(([x, y]) => ({ lon: x, lat: y })),
});

describe('transit-import properties', () => {
  it('Property T1: stitching recovers the original polyline (up to direction) for any split and member orientation. Validates: transit-import slice 1, connected [lon, lat] geometry', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(point, {
          minLength: 3,
          maxLength: 30,
          selector: ([x, y]) => `${String(x)},${String(y)}`,
        }),
        fc.array(fc.nat(), { maxLength: 6 }),
        fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
        (poly, cutSeeds, flips) => {
          const cuts = [...new Set(cutSeeds.map((c) => 1 + (c % (poly.length - 2))))].sort(
            (a, b) => a - b,
          );
          const bounds = [0, ...cuts, poly.length - 1];
          const ways: P[][] = [];
          for (let i = 0; i + 1 < bounds.length; i += 1) {
            ways.push(poly.slice(bounds[i], (bounds[i + 1] as number) + 1));
          }
          const members = ways.map((w, i) =>
            wayMember(i + 1, flips[i % flips.length] ? [...w].reverse() : w),
          );
          const rel: OverpassElement = {
            type: 'relation',
            id: 7,
            tags: { type: 'route', route: 'bus' },
            members,
          };
          const res = normalizeOverpass({ elements: [rel] }, { retrievedAt: AT });
          expect(res.skipped).toEqual([]);
          const got = res.candidates[0]?.feature.geometry.coordinates;
          // A first way with no role carries no direction, so the whole line may come out reversed.
          expect([poly, [...poly].reverse()]).toContainEqual(got);
          expect(res.candidates[0]?.joinGapsMeters).toEqual([]);
        },
      ),
    );
  });

  it('Property T2: every relation ends up accepted-candidate or skipped, never lost. Validates: transit-import slice 1, failures are reported not dropped', () => {
    const relArb = fc.record({
      id: fc.integer({ min: 1, max: 1_000_000 }),
      route: fc.constantFrom('bus', 'tram', 'ferry', 'train', 'minibus'),
      ways: fc.array(fc.array(point, { minLength: 0, maxLength: 4 }), { maxLength: 4 }),
    });
    fc.assert(
      fc.property(fc.uniqueArray(relArb, { maxLength: 8, selector: (r) => r.id }), (rels) => {
        const elements: OverpassElement[] = rels.map((r) => ({
          type: 'relation',
          id: r.id,
          tags: { type: 'route', route: r.route },
          members: r.ways.map((w, i) => wayMember(i, w as P[])),
        }));
        const res = normalizeOverpass({ elements }, { retrievedAt: AT });
        expect(res.candidates.length + res.skipped.length).toBe(rels.length);
      }),
    );
  });

  it('Property T3: validation partitions candidates, accepted routes are in bounds with unique ids. Validates: transit-import slice 1, bounds and duplicates', () => {
    const candArb = fc.record({
      id: fc.integer({ min: 1, max: 5 }),
      coords: fc.array(point, { minLength: 2, maxLength: 5 }),
    });
    fc.assert(
      fc.property(fc.array(candArb, { maxLength: 10 }), (items) => {
        const candidates: RouteCandidate[] = items.map(({ id, coords }) => ({
          joinGapsMeters: [],
          feature: {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: coords },
            properties: {
              routeId: `osm-route-${String(id)}`,
              osmRelationId: id,
              mode: 'bus',
              name: null,
              ref: null,
              operator: null,
              direction: null,
              stops: [],
              provenance: {
                source: 'osm',
                license: 'ODbL',
                attribution: '© OpenStreetMap contributors',
                retrievedAt: AT,
              },
            },
          },
        }));
        const res = validateCandidates(candidates, { bounds: BOUNDS });
        expect(res.features.length + res.skipped.length).toBe(candidates.length);
        const ids = res.features.map((f) => f.properties.routeId);
        expect(new Set(ids).size).toBe(ids.length);
        for (const f of res.features) {
          for (const c of f.geometry.coordinates) expect(insideBounds(c, BOUNDS)).toBe(true);
        }
        for (const s of res.skipped) {
          expect(['OUT_OF_BOUNDS', 'DUPLICATE_ROUTE_ID']).toContain(s.reason);
        }
      }),
    );
  });

  it('Property T4: grid coverage is within [0, 1] and never shrinks when a line is added. Validates: transit-import slice 1, coverage report', () => {
    const line = fc.array(point, { minLength: 2, maxLength: 6 });
    fc.assert(
      fc.property(fc.array(line, { maxLength: 5 }), line, (lines, extra) => {
        const before = coveredCells(lines, BOUNDS, 500);
        const after = coveredCells([...lines, extra] as P[][], BOUNDS, 500);
        expect(before.covered).toBeLessThanOrEqual(before.totalCells);
        expect(after.totalCells).toBe(before.totalCells);
        expect(after.covered).toBeGreaterThanOrEqual(before.covered);
      }),
    );
  });

  it('Property T5: found = accepted + skipped, and the pipeline is deterministic. Validates: transit-import slice 1, report accounting', () => {
    const relArb = fc.record({
      id: fc.integer({ min: 1, max: 50 }),
      coords: fc.array(point, { minLength: 0, maxLength: 5 }),
    });
    fc.assert(
      fc.property(fc.array(relArb, { maxLength: 8 }), (rels) => {
        const response: OverpassResponse = {
          elements: rels.map((r) => ({
            type: 'relation' as const,
            id: r.id,
            tags: { type: 'route', route: 'bus' },
            members: [wayMember(r.id, r.coords as P[])],
          })),
        };
        const a = processOverpass(response, { bbox: BOUNDS, retrievedAt: AT });
        const b = processOverpass(response, { bbox: BOUNDS, retrievedAt: AT });
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
        expect(a.report.routesFound).toBe(rels.length);
        expect(a.report.routesAccepted + a.report.routesSkipped.length).toBe(rels.length);
        expect(a.report.grid.share).toBeGreaterThanOrEqual(0);
        expect(a.report.grid.share).toBeLessThanOrEqual(1);
        expect(a.report.totalKm).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});
