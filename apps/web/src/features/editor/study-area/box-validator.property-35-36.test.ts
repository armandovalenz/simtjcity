// Feature: 2d-editor, Properties 35 and 36: the imported Box_Validator against a reference model
// (geospatial-persistence Requirement 1 criteria 2, 3 and 8) and its metamorphic containment rule.
// The validator is imported from `@simtj/geospatial` (18.23); this file holds no validator.
import type { Position } from '@simtj/contracts';
import { geodesicAreaKm2, validateStudyAreaBox, type BoxCode } from '@simtj/geospatial';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boxDraftToPolygon, type BoxDraft } from './box-draft';

const GRID = 1e6;
const FIXTURE: BoxDraft = { west: -117.04, south: 32.51, east: -116.97, north: 32.55 };
const FIXTURE_BOX = boxDraftToPolygon(FIXTURE);

/** An axis-aligned box that may cross any side of the fixture. */
const arbExtent: fc.Arbitrary<BoxDraft> = fc
  .record({
    west: fc.integer({ min: -117_060_000, max: -116_950_000 }),
    south: fc.integer({ min: 32_490_000, max: 32_570_000 }),
    width: fc.integer({ min: 100, max: 90_000 }),
    height: fc.integer({ min: 100, max: 50_000 }),
  })
  .map((r) => ({
    west: r.west / GRID,
    south: r.south / GRID,
    east: (r.west + r.width) / GRID,
    north: (r.south + r.height) / GRID,
  }));

function corners(d: BoxDraft): Position[] {
  return [
    [d.west, d.south],
    [d.east, d.south],
    [d.east, d.north],
    [d.west, d.north],
  ];
}

type Shape =
  | 'ccw'
  | 'cw'
  | 'rotatedStart'
  | 'sixPositions'
  | 'triangle'
  | 'unclosed'
  | 'withHole'
  | 'diamond'
  | 'zeroWidth'
  | 'zeroHeight'
  | 'repeatedCorner';

const SHAPES: readonly Shape[] = [
  'ccw',
  'cw',
  'rotatedStart',
  'sixPositions',
  'triangle',
  'unclosed',
  'withHole',
  'diamond',
  'zeroWidth',
  'zeroHeight',
  'repeatedCorner',
];

function ringsOf(d: BoxDraft, shape: Shape): Position[][] {
  const c = corners(d);
  const close = (ring: Position[]): Position[] => [...ring, ring[0] as Position];
  const midLon = (d.west + d.east) / 2;
  const midLat = (d.south + d.north) / 2;
  switch (shape) {
    case 'ccw':
      return [close(c)];
    case 'cw':
      return [close([...c].reverse())];
    case 'rotatedStart':
      return [close([c[2] as Position, c[3] as Position, c[0] as Position, c[1] as Position])];
    case 'sixPositions':
      return [
        close([
          c[0] as Position,
          [midLon, d.south],
          c[1] as Position,
          c[2] as Position,
          c[3] as Position,
        ]),
      ];
    case 'triangle':
      return [close([c[0] as Position, c[1] as Position, c[2] as Position])];
    case 'unclosed':
      return [[...c, [d.west, d.south + (d.north - d.south) / 2]]];
    case 'withHole':
      return [
        close(c),
        close([
          [midLon - 1e-6, midLat - 1e-6],
          [midLon + 1e-6, midLat - 1e-6],
          [midLon + 1e-6, midLat + 1e-6],
          [midLon - 1e-6, midLat + 1e-6],
        ]),
      ];
    case 'diamond':
      return [
        close([
          [midLon, d.south],
          [d.east, midLat],
          [midLon, d.north],
          [d.west, midLat],
        ]),
      ];
    case 'zeroWidth':
      return [close(corners({ ...d, east: d.west }))];
    case 'zeroHeight':
      return [close(corners({ ...d, north: d.south }))];
    case 'repeatedCorner':
      return [
        close([
          c[0] as Position,
          c[0] as Position,
          c[1] as Position,
          c[2] as Position,
          c[3] as Position,
        ]),
      ];
  }
}

const polygonOf = (rings: Position[][]): unknown => ({ type: 'Polygon', coordinates: rings });

// --- Reference model ---------------------------------------------------------------------------
// Written from the criteria, not from the implementation: a box has one ring of 5 positions that
// closes, takes exactly two distinct longitudes and two distinct latitudes, and visits each of the
// four combinations once.
function refIsBox(rings: Position[][]): boolean {
  if (rings.length !== 1) return false;
  const ring = rings[0] as Position[];
  if (ring.length !== 5) return false;
  const [first, last] = [ring[0] as Position, ring[4] as Position];
  if (first[0] !== last[0] || first[1] !== last[1]) return false;
  const corner = ring.slice(0, 4);
  const lons = [...new Set(corner.map((p) => p[0]))];
  const lats = [...new Set(corner.map((p) => p[1]))];
  if (lons.length !== 2 || lats.length !== 2) return false;
  const combos = new Set(corner.map((p) => `${String(p[0])}|${String(p[1])}`));
  if (combos.size !== 4) return false;
  // Sides must be axis-parallel: consecutive corners share exactly one coordinate.
  for (let i = 0; i < 4; i += 1) {
    const a = ring[i] as Position;
    const b = ring[i + 1] as Position;
    if ((a[0] === b[0]) === (a[1] === b[1])) return false;
  }
  return true;
}

function refCodes(rings: Position[][], cap: number): Set<BoxCode> {
  const out = new Set<BoxCode>();
  if (!refIsBox(rings)) out.add('NOT_A_BOX');
  const every = rings[0] ?? [];
  if (
    every.some(
      (p) =>
        p[0] < FIXTURE.west || p[0] > FIXTURE.east || p[1] < FIXTURE.south || p[1] > FIXTURE.north,
    )
  ) {
    out.add('OUTSIDE_FIXTURE_BOUNDARY');
  }
  let area: number | null = null;
  if (every.length >= 4) {
    try {
      area = geodesicAreaKm2({ type: 'Polygon', coordinates: [every] });
    } catch {
      area = null;
    }
  }
  if (area !== null && area > cap) out.add('AREA_TOO_LARGE');
  return out;
}

const arbCap = fc.oneof(
  fc.integer({ min: 100, max: 10_000 }).map((n) => n / 1000),
  fc.constantFrom(0.1, 1, 4, 10),
);

describe('Feature: 2d-editor', () => {
  it('Property 35: the Box_Validator matches the reference model (Validates: Requirements 18.24)', () => {
    fc.assert(
      fc.property(
        arbExtent,
        fc.constantFrom(...SHAPES),
        arbCap,
        fc.constantFrom(0.999, 1, 1.001),
        fc.boolean(),
        (extent, shape, capBase, factor, capFromBox) => {
          const rings = ringsOf(extent, shape);
          // Half of the runs set the cap to just below, equal to, or just above the box area.
          let cap = capBase;
          if (capFromBox) {
            const area = geodesicAreaKm2({
              type: 'Polygon',
              coordinates: [ringsOf(extent, 'ccw')[0] as Position[]],
            });
            const scaled = area * factor;
            if (scaled >= 0.1 && scaled <= 10) cap = scaled;
          }
          const result = validateStudyAreaBox(polygonOf(rings), FIXTURE_BOX, cap);
          const expected = refCodes(rings, cap);
          expect(new Set(result.codes)).toEqual(expected);
          expect(result.valid).toBe(expected.size === 0);
        },
      ),
    );
  });

  it('Property 36: boxes inside an accepted box are accepted (Validates: Requirements 18.25)', () => {
    fc.assert(
      fc.property(
        arbExtent,
        arbCap,
        fc.record({
          a: fc.double({ min: 0, max: 0.95, noNaN: true }),
          b: fc.double({ min: 0.05, max: 1, noNaN: true }),
          c: fc.double({ min: 0, max: 0.95, noNaN: true }),
          d: fc.double({ min: 0.05, max: 1, noNaN: true }),
        }),
        (outer, cap, f) => {
          const accepted = validateStudyAreaBox(boxDraftToPolygon(outer), FIXTURE_BOX, cap);
          fc.pre(accepted.valid);
          const w = outer.east - outer.west;
          const h = outer.north - outer.south;
          const x0 = Math.min(f.a, f.b - 0.01);
          const y0 = Math.min(f.c, f.d - 0.01);
          const inner: BoxDraft = {
            west: outer.west + w * x0,
            east: outer.west + w * f.b,
            south: outer.south + h * y0,
            north: outer.south + h * f.d,
          };
          fc.pre(inner.west < inner.east && inner.south < inner.north);
          expect(validateStudyAreaBox(boxDraftToPolygon(inner), FIXTURE_BOX, cap).valid).toBe(true);
        },
      ),
    );
  });
});
