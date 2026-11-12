import type { AxisAlignedBox } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boxExtent } from '../box.js';
import { localFrame } from '../metric.js';
import { boxFormArbitrary, buildFeatureIndex } from '../testing/index.js';
import { gatewayCandidateEdges } from './gateway-candidates.js';

const BOX: AxisAlignedBox = {
  type: 'Polygon',
  coordinates: [
    [
      [-117.025, 32.52],
      [-117.01, 32.52],
      [-117.01, 32.53],
      [-117.025, 32.53],
      [-117.025, 32.52],
    ],
  ],
};
const BBOX: [number, number, number, number] = [-117.03, 32.51, -117.0, 32.54];
const metersPerLat = localFrame(32.525).metersPerDegreeLat;
const edge = (edgeId: string, coordinates: [number, number][]) => ({
  edgeId,
  allowsVehicles: true,
  coordinates,
});

describe('gatewayCandidateEdges', () => {
  const index = buildFeatureIndex(
    'net-t',
    [
      edge('edge-z-crossing', [
        [-117.03, 32.525],
        [-117.02, 32.525],
      ]), // crosses the west side: distance 0
      edge('edge-near', [
        [-117.02, 32.5199],
        [-117.015, 32.5199],
      ]), // ~11 m south of the south side
      edge('edge-interior', [
        [-117.02, 32.525],
        [-117.015, 32.525],
      ]),
      edge('edge-far', [
        [-117.02, 32.51],
        [-117.015, 32.51],
      ]),
    ],
    [],
    BBOX,
  );

  it('lists edges within tolerance, sorted by edgeId', () => {
    const ids = gatewayCandidateEdges(index, BOX, 15).map((e) => e.edgeId);
    expect(ids).toEqual(['edge-near', 'edge-z-crossing']);
  });

  it('excludes the near edge when the tolerance is below its distance', () => {
    const d = 0.0001 * metersPerLat; // 11.1 m
    expect(d).toBeGreaterThan(10);
    expect(gatewayCandidateEdges(index, BOX, 10).map((e) => e.edgeId)).toEqual(['edge-z-crossing']);
  });

  it('includes an edge exactly at the tolerance', () => {
    const d = 0.0001 * metersPerLat;
    const ids = gatewayCandidateEdges(index, BOX, d + 1e-6).map((e) => e.edgeId);
    expect(ids).toContain('edge-near');
  });

  it('returns nothing for a negative, NaN or infinite-negative tolerance', () => {
    for (const t of [-1, Number.NaN, Number.NEGATIVE_INFINITY]) {
      expect(gatewayCandidateEdges(index, BOX, t)).toEqual([]);
    }
  });

  it('does not mutate the feature index', () => {
    const before = JSON.stringify(index);
    gatewayCandidateEdges(index, BOX, 15);
    expect(JSON.stringify(index)).toBe(before);
  });
});

describe('gatewayCandidateEdges properties', () => {
  // Property: monotone in tolerance, and every candidate is within tolerance of some box side.
  it('is monotone in tolerance and sorted (G-04)', () => {
    fc.assert(
      fc.property(
        boxFormArbitrary,
        fc.array(
          fc.tuple(
            fc.double({ min: -0.0005, max: 0.0005, noNaN: true }),
            fc.double({ min: -0.0005, max: 0.0005, noNaN: true }),
            fc.double({ min: -0.0005, max: 0.0005, noNaN: true }),
            fc.double({ min: -0.0005, max: 0.0005, noNaN: true }),
          ),
          { maxLength: 12 },
        ),
        fc.double({ min: 0, max: 60, noNaN: true }),
        fc.double({ min: 0, max: 60, noNaN: true }),
        ({ box, extent }, offsets, t1, t2) => {
          const edges = offsets.map(([a, b, c, d], i) =>
            edge(`edge-${String(i).padStart(3, '0')}`, [
              [extent.west + a, extent.south + b],
              [extent.east + c, extent.north + d],
            ]),
          );
          const idx = buildFeatureIndex(
            'net-t',
            edges,
            [],
            [extent.west - 0.01, extent.south - 0.01, extent.east + 0.01, extent.north + 0.01],
          );
          const lo = Math.min(t1, t2);
          const hi = Math.max(t1, t2);
          const small = gatewayCandidateEdges(idx, box, lo).map((e) => e.edgeId);
          const large = gatewayCandidateEdges(idx, box, hi).map((e) => e.edgeId);
          expect(large).toEqual([...large].sort());
          for (const id of small) expect(large).toContain(id);
          expect(boxExtent(box)).toEqual(extent);
        },
      ),
    );
  });
});
