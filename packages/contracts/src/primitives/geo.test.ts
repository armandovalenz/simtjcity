import { describe, expect, it } from 'vitest';
import { MAX_POLYGON_VERTICES } from '../constants/bounds.js';
import { AxisAlignedBoxSchema, BboxWgs84Schema, PolygonSchema, PositionSchema } from './geo.js';

const box = (coords: [number, number][]) => ({ type: 'Polygon', coordinates: [coords] });
const ZONA_RIO_BOX: [number, number][] = [
  [-117.03, 32.52],
  [-117.01, 32.52],
  [-117.01, 32.53],
  [-117.03, 32.53],
  [-117.03, 32.52],
];

describe('PositionSchema', () => {
  it('accepts [lon, lat] in range and rejects everything else', () => {
    expect(PositionSchema.safeParse([-180, 90]).success).toBe(true);
    for (const bad of [[181, 0], [0, -91], [Number.NaN, 0], [0], [0, 0, 0]]) {
      expect(PositionSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('PolygonSchema (RF-11)', () => {
  it('accepts a closed ring', () => {
    expect(PolygonSchema.safeParse(box(ZONA_RIO_BOX)).success).toBe(true);
  });

  it('rejects an open ring at the ring path', () => {
    const open = box([...ZONA_RIO_BOX.slice(0, 4), [-117.02, 32.52]]);
    const result = PolygonSchema.safeParse(open);
    expect(result.error?.issues.map((i) => i.path)).toEqual([['coordinates', 0]]);
  });

  it('rejects a ring of fewer than 4 positions', () => {
    const result = PolygonSchema.safeParse(box(ZONA_RIO_BOX.slice(0, 3)));
    expect(result.error?.issues.map((i) => i.path)).toEqual([['coordinates', 0]]);
  });

  it('rejects more than MAX_POLYGON_VERTICES positions in total', () => {
    const ring: [number, number][] = Array.from({ length: 600 }, (_, i) => [i / 1_000, 0]);
    ring.push([0, 0]);
    ring[ring.length - 2] = [0, 1];
    const result = PolygonSchema.safeParse({ type: 'Polygon', coordinates: [ring, ring] });
    expect(2 * ring.length).toBeGreaterThan(MAX_POLYGON_VERTICES);
    expect(result.error?.issues.map((i) => i.path)).toEqual([['coordinates']]);
  });

  it('rejects undeclared members', () => {
    expect(PolygonSchema.safeParse({ ...box(ZONA_RIO_BOX), bbox: [0, 0, 1, 1] }).success).toBe(
      false,
    );
  });
});

describe('AxisAlignedBoxSchema (RF-11b)', () => {
  it('accepts an axis-aligned rectangle', () => {
    expect(AxisAlignedBoxSchema.safeParse(box(ZONA_RIO_BOX)).success).toBe(true);
  });

  it.each([
    [
      'a skewed quadrilateral',
      [
        [-117.03, 32.52],
        [-117.01, 32.521],
        [-117.01, 32.53],
        [-117.03, 32.53],
        [-117.03, 32.52],
      ],
    ],
    [
      'a ring with 6 positions',
      [...ZONA_RIO_BOX.slice(0, 2), [-117.01, 32.525], ...ZONA_RIO_BOX.slice(2)],
    ],
    [
      'repeated corners',
      [
        [-117.03, 32.52],
        [-117.01, 32.52],
        [-117.03, 32.52],
        [-117.01, 32.52],
        [-117.03, 32.52],
      ],
    ],
  ] as [string, [number, number][]][])('rejects %s with NOT_A_BOX', (_name, coords) => {
    const issues = AxisAlignedBoxSchema.safeParse(box(coords)).error?.issues ?? [];
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      path: ['coordinates', 0],
      params: { fieldCode: 'NOT_A_BOX' },
    });
  });

  it('reports an open ring once, as RF-11', () => {
    const open = box([...ZONA_RIO_BOX.slice(0, 4), [-117.02, 32.52]]);
    const issues = AxisAlignedBoxSchema.safeParse(open).error?.issues ?? [];
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ params: { fieldCode: 'INVARIANT_VIOLATED' } });
  });
});

describe('BboxWgs84Schema (RF-11c)', () => {
  it('requires min < max on both axes', () => {
    expect(BboxWgs84Schema.safeParse([-117.03, 32.52, -117.01, 32.53]).success).toBe(true);
    const flat = BboxWgs84Schema.safeParse([-117.03, 32.52, -117.03, 32.53]);
    expect(flat.error?.issues.map((i) => i.path)).toEqual([[]]);
    expect(BboxWgs84Schema.safeParse([0, 1, 1, 0]).success).toBe(false);
    expect(BboxWgs84Schema.safeParse([0, 0, Number.POSITIVE_INFINITY, 1]).success).toBe(false);
  });
});
