// Properties of the sidewalks reader (G-3). Generators are bounded by the contract limits.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readSidewalks } from './sidewalks.js';

const NET = 'net-prop-v1';
const edgeId = fc.stringMatching(/^-?[0-9]{1,6}(#[0-9]{1,2})?$/);
const sideArb = fc.constantFrom<'LEFT' | 'RIGHT'>('LEFT', 'RIGHT');
const letter = (side: 'LEFT' | 'RIGHT'): string => (side === 'LEFT' ? 'L' : 'R');
const coordinates = [
  [-117.0, 32.52],
  [-117.001, 32.521],
];

interface SwSpec {
  edge: string;
  side: 'LEFT' | 'RIGHT';
  tagged: boolean;
}
const feature = (s: SwSpec): Record<string, unknown> => ({
  type: 'Feature',
  id: `sw:${s.edge}:${letter(s.side)}`,
  geometry: { type: 'LineString', coordinates },
  properties: {
    kind: 'sidewalk',
    source: s.tagged ? 'OSM_SIDEWALK_TAG' : 'DERIVED_OFFSET',
    side: s.side,
    hostEdgeId: s.edge,
    osmWayIds: [1],
    offsetMeters: 3.6,
  },
});
const doc = (features: unknown[]): Record<string, unknown> => ({
  type: 'FeatureCollection',
  schemaVersion: '1.0.0',
  networkRevisionId: NET,
  visualOnly: true,
  dataLabel: 'DECORATIVE_SIDEWALKS',
  features,
});

/** Unique (edge, side) specs, so IDs are unique by construction. */
const specs = fc
  .uniqueArray(fc.record({ edge: edgeId, side: sideArb, tagged: fc.boolean() }), {
    maxLength: 40,
    selector: (s) => `${s.edge}:${s.side}`,
  })
  .filter((list) => list.length > 0);
const crossingIds = fc.uniqueArray(fc.integer({ min: 1, max: 2 ** 40 }), { maxLength: 10 });
const crossingFeature = (n: number): Record<string, unknown> => ({
  type: 'Feature',
  id: `cr:${String(n)}`,
  geometry: { type: 'Point', coordinates: [-117.0, 32.52] },
  properties: { kind: 'crossing', source: 'OSM_NODE', osmNodeId: n },
});

describe('readSidewalks properties', () => {
  // Property S-R1. Validates: proposal section 8 (G-3), host-edge resolution and counts.
  it('Property S-R1: a consistent document is accepted and its counts add up', () => {
    fc.assert(
      fc.property(specs, crossingIds, (list, nodes) => {
        const result = readSidewalks(doc([...list.map(feature), ...nodes.map(crossingFeature)]), {
          networkRevisionId: NET,
          edgeIds: list.map((s) => s.edge),
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.counts.sidewalks).toBe(list.length);
        expect(result.counts.crossings).toBe(nodes.length);
        expect(result.counts.total).toBe(list.length + nodes.length);
      }),
    );
  });

  // Property S-R2. Validates: host-edge resolution.
  it('Property S-R2: removing one host edge from the revision fails and names a feature of that host', () => {
    fc.assert(
      fc.property(specs, fc.nat(), (list, pick) => {
        const missing = (list[pick % list.length] as SwSpec).edge;
        const edgeIds = list.map((s) => s.edge).filter((e) => e !== missing);
        const result = readSidewalks(doc(list.map(feature)), { networkRevisionId: NET, edgeIds });
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.code).toBe('UNKNOWN_HOST_EDGE');
        for (const id of result.ids) expect(id.startsWith(`sw:${missing}:`)).toBe(true);
      }),
    );
  });

  // Property S-R3. Validates: id uniqueness.
  it('Property S-R3: repeating any feature fails with DUPLICATE_FEATURE_ID', () => {
    fc.assert(
      fc.property(specs, fc.nat(), (list, pick) => {
        const features = list.map(feature);
        features.push(features[pick % features.length] as Record<string, unknown>);
        const result = readSidewalks(doc(features), {
          networkRevisionId: NET,
          edgeIds: list.map((s) => s.edge),
        });
        expect(result).toMatchObject({ ok: false, code: 'DUPLICATE_FEATURE_ID' });
      }),
    );
  });

  // Property S-R4. Validates: an sw id embeds its own hostEdgeId and side.
  it('Property S-R4: flipping the side letter of one id fails with SIDEWALK_ID_MISMATCH', () => {
    fc.assert(
      fc.property(specs, fc.nat(), (list, pick) => {
        const index = pick % list.length;
        const features = list.map(feature);
        const target = features[index] as { id: string };
        target.id = target.id.endsWith(':L')
          ? target.id.replace(/:L$/, ':R')
          : target.id.replace(/:R$/, ':L');
        const result = readSidewalks(doc(features), {
          networkRevisionId: NET,
          edgeIds: list.map((s) => s.edge),
        });
        // A flipped id can collide with its sibling side's id; either refusal is correct.
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(['SIDEWALK_ID_MISMATCH', 'DUPLICATE_FEATURE_ID']).toContain(result.code);
        }
      }),
    );
  });
});
