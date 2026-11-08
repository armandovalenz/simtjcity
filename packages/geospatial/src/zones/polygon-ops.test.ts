import type { Polygon, Position } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AREA_EPSILON_DEG2,
  clipToBox,
  pointInPolygon,
  polygonArea,
  segmentCrossings,
} from './polygon-ops.js';

const square: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
      [0, 0],
    ],
  ],
};
const withHole: Polygon = {
  type: 'Polygon',
  coordinates: [
    ...square.coordinates,
    [
      [1, 1],
      [1, 3],
      [3, 3],
      [3, 1],
      [1, 1],
    ],
  ],
};
// Concave "C" opening to the east, with a reflex vertex at (2,2).
const concave: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [4, 0],
      [4, 1],
      [2, 1],
      [2, 3],
      [4, 3],
      [4, 4],
      [0, 4],
      [0, 0],
    ],
  ],
};
const box = { west: 0, south: 0, east: 4, north: 4 };

describe('AREA_EPSILON_DEG2', () => {
  it('is 1e-12', () => {
    expect(AREA_EPSILON_DEG2).toBe(1e-12);
  });
});

describe('pointInPolygon', () => {
  it('classifies inside, boundary and outside points', () => {
    expect(pointInPolygon([2, 2], square)).toBe('INSIDE');
    expect(pointInPolygon([0, 2], square)).toBe('ON_BOUNDARY');
    expect(pointInPolygon([4, 4], square)).toBe('ON_BOUNDARY');
    expect(pointInPolygon([5, 2], square)).toBe('OUTSIDE');
  });
  it('treats a hole interior as outside and a hole boundary as boundary', () => {
    expect(pointInPolygon([2, 2], withHole)).toBe('OUTSIDE');
    expect(pointInPolygon([1, 2], withHole)).toBe('ON_BOUNDARY');
    expect(pointInPolygon([0.5, 0.5], withHole)).toBe('INSIDE');
  });
  it('handles concave polygons and ray-through-vertex cases', () => {
    expect(pointInPolygon([3, 2], concave)).toBe('OUTSIDE');
    expect(pointInPolygon([1, 2], concave)).toBe('INSIDE');
    expect(pointInPolygon([-1, 3], concave)).toBe('OUTSIDE'); // ray passes through vertices
  });
  it('treats the floating-point midpoint of a diagonal side as ON_BOUNDARY (task 4.1 counterexample)', () => {
    const diamond: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-116.9975, 32.5022],
          [-116.9977, 32.5024],
          [-116.9975, 32.5026],
          [-116.9973, 32.5024],
          [-116.9975, 32.5022],
        ],
      ],
    };
    const a = diamond.coordinates[0]?.[0] as Position;
    const b = diamond.coordinates[0]?.[1] as Position;
    const mid: Position = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    expect(pointInPolygon(a, diamond)).toBe('ON_BOUNDARY');
    expect(pointInPolygon(b, diamond)).toBe('ON_BOUNDARY');
    expect(pointInPolygon(mid, diamond)).toBe('ON_BOUNDARY');
    expect(
      segmentCrossings([a, b], diamond.coordinates[0] as Position[]).map((c) => c.kind),
    ).not.toContain('PROPER');
    // A point ~1 m off the side is still classified by side, not captured by the tolerance.
    expect(pointInPolygon([mid[0] + 1e-5, mid[1]], diamond)).toBe('INSIDE');
    expect(pointInPolygon([mid[0] - 1e-5, mid[1]], diamond)).toBe('OUTSIDE');
  });
  it('returns OUTSIDE for a polygon with no rings', () => {
    expect(pointInPolygon([0, 0], { type: 'Polygon', coordinates: [] })).toBe('OUTSIDE');
  });
});

describe('segmentCrossings', () => {
  const ring = square.coordinates[0] as Position[];
  it('reports a proper crossing with its point and parameter', () => {
    const result = segmentCrossings(
      [
        [2, 2],
        [6, 2],
      ],
      ring,
    );
    expect(result).toEqual([{ kind: 'PROPER', point: [4, 2], t: 0.5 }]);
  });
  it('reports a touching endpoint, not a proper crossing', () => {
    const result = segmentCrossings(
      [
        [2, 2],
        [4, 2],
      ],
      ring,
    );
    expect(result).toEqual([{ kind: 'TOUCH', point: [4, 2], t: 1 }]);
  });
  it('reports both ends of a collinear overlap as touching points', () => {
    const result = segmentCrossings(
      [
        [1, 0],
        [3, 0],
      ],
      ring,
    );
    expect(result.every((c) => c.kind === 'TOUCH')).toBe(true);
    expect(result.map((c) => c.t)).toEqual([0, 1]);
  });
  it('reports nothing for a disjoint segment', () => {
    expect(
      segmentCrossings(
        [
          [5, 5],
          [6, 6],
        ],
        ring,
      ),
    ).toEqual([]);
  });
});

describe('clipToBox', () => {
  it('returns the ring unchanged when it lies inside the box', () => {
    const ring = square.coordinates[0] as Position[];
    expect(clipToBox(ring, box)).toHaveLength(ring.length);
  });
  it('clips an overlapping ring to the shared area', () => {
    const ring: Position[] = [
      [2, 2],
      [6, 2],
      [6, 6],
      [2, 6],
      [2, 2],
    ];
    const clipped = clipToBox(ring, box);
    expect(polygonArea({ type: 'Polygon', coordinates: [clipped] })).toBe(4);
    expect(clipped[0]).toEqual(clipped[clipped.length - 1]);
  });
  it('returns an empty ring when disjoint, and zero area when only touching a side', () => {
    const apart: Position[] = [
      [5, 0],
      [6, 0],
      [6, 1],
      [5, 1],
      [5, 0],
    ];
    expect(clipToBox(apart, box)).toEqual([]);
    const touching: Position[] = [
      [4, 0],
      [6, 0],
      [6, 1],
      [4, 1],
      [4, 0],
    ];
    const clipped = clipToBox(touching, box);
    expect(polygonArea({ type: 'Polygon', coordinates: [clipped] })).toBeLessThanOrEqual(
      AREA_EPSILON_DEG2,
    );
  });
});

describe('polygonArea', () => {
  it('computes outer minus holes in square degrees, independent of orientation', () => {
    expect(polygonArea(square)).toBe(16);
    expect(polygonArea(withHole)).toBe(12);
    const reversed: Polygon = {
      type: 'Polygon',
      coordinates: [[...(square.coordinates[0] as Position[])].reverse()],
    };
    expect(polygonArea(reversed)).toBe(16);
    expect(polygonArea(concave)).toBe(12);
  });
});

describe('properties', () => {
  const lattice = fc.integer({ min: -8, max: 12 });
  const point = fc.tuple(lattice, lattice).map(([x, y]): Position => [x, y]);

  it('pointInPolygon on an axis-aligned square matches a direct comparison', () => {
    fc.assert(
      fc.property(point, (p) => {
        const [x, y] = p;
        const expected =
          x < 0 || x > 4 || y < 0 || y > 4
            ? 'OUTSIDE'
            : x === 0 || x === 4 || y === 0 || y === 4
              ? 'ON_BOUNDARY'
              : 'INSIDE';
        expect(pointInPolygon(p, square)).toBe(expected);
      }),
    );
  });

  it('clipping a rectangle equals the area of the rectangle intersection', () => {
    const rect = fc
      .tuple(lattice, lattice, fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 8 }))
      .map(([x, y, w, h]) => ({ x, y, w, h }));
    fc.assert(
      fc.property(rect, ({ x, y, w, h }) => {
        const ring: Position[] = [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
          [x, y],
        ];
        const clipped = clipToBox(ring, box);
        const overlapW = Math.max(0, Math.min(x + w, 4) - Math.max(x, 0));
        const overlapH = Math.max(0, Math.min(y + h, 4) - Math.max(y, 0));
        const area =
          clipped.length === 0 ? 0 : polygonArea({ type: 'Polygon', coordinates: [clipped] });
        expect(area).toBeCloseTo(overlapW * overlapH, 9);
      }),
    );
  });
});
