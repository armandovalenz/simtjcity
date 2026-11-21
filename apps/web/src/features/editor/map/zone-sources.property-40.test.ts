// Feature: 2d-editor, Property 40: Zone and gateway sources mirror the zone set
import type { Position, TrafficInput, ZoneSet } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { must } from '../testing/fixtures';
import {
  distanceToBoxRing,
  gatewaySourceData,
  zoneSourceData,
  type BoxExtentLike,
} from './sources';

const BOX: BoxExtentLike = { west: -117.02, south: 32.52, east: -117.0, north: 32.54 };
const LABELS = {
  gateway: (n: string) => `Gateway to ${n}`,
  enters: '▶ enters',
  leaves: '◀ leaves',
};

const arbPos: fc.Arbitrary<Position> = fc
  .tuple(
    fc.integer({ min: -1_170_400, max: -1_169_800 }),
    fc.integer({ min: 325_100, max: 325_500 }),
  )
  .map(([x, y]) => [x / 1e4, y / 1e4]);

const arbWorld = fc
  .record({
    zones: fc.uniqueArray(fc.integer({ min: 1, max: 30 }), { minLength: 1, maxLength: 5 }),
    edges: fc.uniqueArray(fc.integer({ min: 1, max: 40 }), { maxLength: 8 }),
  })
  .chain(({ zones, edges }) =>
    fc.record({
      kinds: fc.array(fc.constantFrom('INTERNAL' as const, 'SURROUNDING' as const), {
        minLength: zones.length,
        maxLength: zones.length,
      }),
      lines: fc.array(fc.tuple(arbPos, arbPos), {
        minLength: edges.length,
        maxLength: edges.length,
      }),
      owner: fc.array(fc.nat({ max: zones.length - 1 }), {
        minLength: edges.length,
        maxLength: edges.length,
      }),
      directions: fc.array(fc.constantFrom('SOURCE', 'SINK', 'BOTH', null), {
        minLength: edges.length,
        maxLength: edges.length,
      }),
      zones: fc.constant(zones),
      edges: fc.constant(edges),
    }),
  );

describe('Feature: 2d-editor', () => {
  it('Property 40: zone and gateway sources mirror the zone set (Validates: Requirements 19.5, 19.8, 21.5)', () => {
    fc.assert(
      fc.property(arbWorld, (w) => {
        const edgeId = (i: number): string => `e-${String(w.edges[i])}`;
        const zoneSet: ZoneSet = {
          schemaVersion: '1.0.0',
          zoneSetRevisionId: 'zones-0001',
          networkRevisionId: 'net-0001',
          type: 'FeatureCollection',
          features: w.zones.map((z, zi) => ({
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-117.1, 32.4],
                  [-117.09, 32.4],
                  [-117.09, 32.41],
                  [-117.1, 32.4],
                ],
              ],
            },
            properties: {
              zoneId: `zone-${String(z)}`,
              name: `Zone ${String(z)}`,
              kind: w.kinds[zi] ?? 'INTERNAL',
              gatewayEdgeIds:
                w.kinds[zi] === 'SURROUNDING'
                  ? w.edges
                      .map((_, i) => i)
                      .filter((i) => w.owner[i] === zi)
                      .map(edgeId)
                  : [],
              sourceEdgeIds: [],
              sinkEdgeIds: [],
            },
          })),
        };
        const geometries = new Map(
          w.lines.map((line, i) => [edgeId(i), [line[0], line[1]]] as const),
        );
        const inputs: TrafficInput[] = w.edges.flatMap((_, i) => {
          const d = w.directions[i];
          const owner = zoneSet.features[w.owner[i] ?? 0];
          return d === null || d === undefined || owner === undefined
            ? []
            : [{ edgeId: edgeId(i), zoneId: owner.properties.zoneId, direction: d }];
        });

        // One polygon per zone, keyed by zoneId, with its kind and name (19.5).
        const zones = zoneSourceData(zoneSet);
        expect(zones.features.map((f) => f.properties['fid'])).toEqual(
          zoneSet.features.map((f) => f.properties.zoneId),
        );
        zones.features.forEach((f, i) => {
          const z = zoneSet.features[i] as ZoneSet['features'][number];
          expect(f.geometry).toEqual(z.geometry);
          expect(f.properties['kind']).toBe(z.properties.kind);
          expect(f.properties['name']).toBe(z.properties.name);
        });

        const gw = gatewaySourceData(zoneSet, geometries, BOX, inputs, LABELS);
        const diamonds = gw.features.filter((f) => f.properties['kind'] === 'gateway');
        const expectedGateways = zoneSet.features.flatMap((z) =>
          z.properties.kind === 'SURROUNDING'
            ? z.properties.gatewayEdgeIds.map((e) => ({ e, name: z.properties.name }))
            : [],
        );
        // One diamond per Gateway_Edge of a Surrounding_Zone, labeled with the zone (19.8).
        expect(diamonds.map((d) => d.properties['edgeId'])).toEqual(
          expectedGateways.map((g) => g.e),
        );
        diamonds.forEach((d, i) => {
          const g = expectedGateways[i] as (typeof expectedGateways)[number];
          expect(d.properties['label']).toBe(`Gateway to ${g.name}`);
          // At the end of the edge that is closer to the box ring.
          const line = must(geometries.get(g.e));
          const at = d.geometry.coordinates as Position;
          const other = at[0] === line[0][0] && at[1] === line[0][1] ? line[1] : line[0];
          expect(distanceToBoxRing(at, BOX)).toBeLessThanOrEqual(distanceToBoxRing(other, BOX));
        });
        // One ▶ marker for SOURCE, one ◀ for SINK, both for BOTH, each with its text (21.5).
        const markers = gw.features.filter((f) => f.properties['kind'] === 'input');
        const gatewayEdges = new Set(expectedGateways.map((g) => g.e));
        const shownInputs = inputs.filter((i) => gatewayEdges.has(i.edgeId));
        const expectedCount = shownInputs.reduce((n, i) => n + (i.direction === 'BOTH' ? 2 : 1), 0);
        expect(markers).toHaveLength(expectedCount);
        for (const m of markers) {
          expect(m.properties['label']).toBe(
            m.properties['direction'] === 'SOURCE' ? '▶ enters' : '◀ leaves',
          );
        }
        // Feature ids are unique, so promoteId and feature state work.
        const ids = gw.features.map((f) => f.properties['fid']);
        expect(new Set(ids).size).toBe(ids.length);
      }),
    );
  });
});
