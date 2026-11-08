import type { Polygon, Position } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pointInPolygon } from './polygon-ops.js';
import { deriveZoneMemberEdges } from './zone-edge-deriver.js';
import { bruteForceWithin, buildFeatureIndex, zoneScenarioArbitrary } from '../testing/index.js';

const BBOX: [number, number, number, number] = [-117, 32.5, -116.99, 32.51];
const p = (x: number, y: number): Position => [-117 + x * 1e-4, 32.5 + y * 1e-4];
const square: Polygon = {
  type: 'Polygon',
  coordinates: [[p(1, 1), p(5, 1), p(5, 5), p(1, 5), p(1, 1)]],
};
// L shape with its reflex vertex at (2, 2).
const lShape: Polygon = {
  type: 'Polygon',
  coordinates: [[p(0, 0), p(4, 0), p(4, 2), p(2, 2), p(2, 4), p(0, 4), p(0, 0)]],
};
const edge = (edgeId: string, coordinates: Position[], allowsVehicles = true) => ({
  edgeId,
  allowsVehicles,
  coordinates,
});

describe('deriveZoneMemberEdges', () => {
  it('returns sorted vehicle-permitted edges inside or on the polygon', () => {
    const index = buildFeatureIndex(
      'net-t',
      [
        edge('edge-c', [p(2, 2), p(3, 3)]), // inside
        edge('edge-a', [p(1, 1), p(5, 1)]), // on the boundary
        edge('edge-b', [p(0, 3), p(3, 3)]), // crosses out
        edge('edge-bus', [p(2, 2), p(3, 2)], false), // inside but not vehicle-permitted
        edge('edge-far', [p(8, 8), p(9, 9)]), // outside
      ],
      [],
      BBOX,
    );
    expect(deriveZoneMemberEdges(square, index)).toEqual(['edge-a', 'edge-c']);
  });

  it('rejects a segment that leaves through a reflex vertex without a proper crossing', () => {
    // (4,2)-(2,4) joins two polygon vertices but runs outside the notch.
    const index = buildFeatureIndex(
      'net-t',
      [edge('edge-out', [p(4, 2), p(2, 4)]), edge('edge-in', [p(3, 1), p(1, 3)])],
      [],
      BBOX,
    );
    expect(bruteForceWithin(index.edges[0]?.coordinates ?? [], lShape)).toBe(false);
    expect(deriveZoneMemberEdges(lShape, index)).toEqual(['edge-in']);
  });

  it('treats a hole as outside and an edge inside the hole is excluded', () => {
    const holed: Polygon = {
      type: 'Polygon',
      coordinates: [
        [p(0, 0), p(8, 0), p(8, 8), p(0, 8), p(0, 0)],
        [p(2, 2), p(2, 6), p(6, 6), p(6, 2), p(2, 2)],
      ],
    };
    const index = buildFeatureIndex(
      'net-t',
      [
        edge('edge-hole', [p(3, 3), p(4, 4)]),
        edge('edge-ring', [p(1, 1), p(1, 7)]),
        edge('edge-hole-rim', [p(2, 2), p(2, 6)]),
      ],
      [],
      BBOX,
    );
    expect(deriveZoneMemberEdges(holed, index)).toEqual(['edge-hole-rim', 'edge-ring']);
  });

  it('returns [] for an empty polygon and for a polygon outside the grid', () => {
    const index = buildFeatureIndex('net-t', [edge('edge-a', [p(1, 1), p(2, 2)])], [], BBOX);
    expect(deriveZoneMemberEdges({ type: 'Polygon', coordinates: [] }, index)).toEqual([]);
    const far: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-110, 30],
          [-109, 30],
          [-109, 31],
          [-110, 30],
        ],
      ],
    };
    expect(deriveZoneMemberEdges(far, index)).toEqual([]);
  });

  it('lets one edge belong to two overlapping zones (A-26)', () => {
    const index = buildFeatureIndex('net-t', [edge('edge-a', [p(2, 2), p(3, 3)])], [], BBOX);
    expect(deriveZoneMemberEdges(square, index)).toEqual(['edge-a']);
    expect(deriveZoneMemberEdges(lShape, index)).toEqual([]);
  });
});

describe('Zone_Edge_Deriver properties', () => {
  it('Property 19: equals the brute-force containment check. Validates: Requirements 26.31', () => {
    fc.assert(
      fc.property(zoneScenarioArbitrary, ({ polygon, index }) => {
        const expected = index.edges
          .filter((e) => e.allowsVehicles && bruteForceWithin(e.coordinates, polygon))
          .map((e) => e.edgeId)
          .sort();
        const actual = deriveZoneMemberEdges(polygon, index);
        expect(actual).toEqual(expected);
        const byId = new Map(index.edges.map((e) => [e.edgeId, e]));
        for (const id of actual) {
          for (const vertex of byId.get(id)?.coordinates ?? []) {
            expect(pointInPolygon(vertex, polygon)).not.toBe('OUTSIDE');
          }
        }
      }),
    );
  });
});
