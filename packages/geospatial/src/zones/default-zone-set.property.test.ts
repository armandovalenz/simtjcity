// Task 29.2: the property test of the Default_Zone_Set_Builder (geospatial-persistence 30.18).
import { MAX_ZONES, type AxisAlignedBox, type Position } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boxExtent } from '../box.js';
import { buildFeatureIndex } from '../testing/index.js';
import { buildDefaultZoneSet } from './default-zone-set.js';
import { gatewayCandidateEdges } from './gateway-candidates.js';
import { validateZones } from './zone-validator.js';
import { writeTaz } from './taz-writer.js';

const WEST = -117.0;
const SOUTH = 32.5;
const SPAN = 0.006; // about 560 m by 670 m
const BOX: AxisAlignedBox = {
  type: 'Polygon',
  coordinates: [
    [
      [WEST, SOUTH],
      [WEST + SPAN, SOUTH],
      [WEST + SPAN, SOUTH + SPAN],
      [WEST, SOUTH + SPAN],
      [WEST, SOUTH],
    ],
  ],
};
const INDEX_BBOX: [number, number, number, number] = [
  WEST - 0.01,
  SOUTH - 0.01,
  WEST + 0.016,
  SOUTH + 0.016,
];

interface GeneratedEdge {
  readonly edgeId: string;
  readonly allowsVehicles: boolean;
  readonly coordinates: Position[];
}

const fraction = fc.integer({ min: 5, max: 95 }).map((n) => n / 100);
const crossingEdge = fc
  .tuple(fc.constantFrom('north', 'east', 'south', 'west'), fraction, fc.boolean(), fc.boolean())
  .map(([side, at, outwardFirst, vehicles]): Omit<GeneratedEdge, 'edgeId'> => {
    const a = at * SPAN;
    const inner: Position =
      side === 'north'
        ? [WEST + a, SOUTH + SPAN - 0.0008]
        : side === 'south'
          ? [WEST + a, SOUTH + 0.0008]
          : side === 'east'
            ? [WEST + SPAN - 0.0008, SOUTH + a]
            : [WEST + 0.0008, SOUTH + a];
    const outer: Position =
      side === 'north'
        ? [WEST + a, SOUTH + SPAN + 0.0008]
        : side === 'south'
          ? [WEST + a, SOUTH - 0.0008]
          : side === 'east'
            ? [WEST + SPAN + 0.0008, SOUTH + a]
            : [WEST - 0.0008, SOUTH + a];
    return {
      allowsVehicles: vehicles,
      coordinates: outwardFirst ? [outer, inner] : [inner, outer],
    };
  });
const insideEdge = fc
  .tuple(fraction, fraction, fraction, fraction, fc.boolean())
  .map(([x1, y1, x2, y2, vehicles]): Omit<GeneratedEdge, 'edgeId'> => ({
    allowsVehicles: vehicles,
    coordinates: [
      [WEST + 0.001 + x1 * 0.004, SOUTH + 0.001 + y1 * 0.004],
      [WEST + 0.001 + x2 * 0.004, SOUTH + 0.001 + y2 * 0.004],
    ],
  }));
const outsideEdge = fraction.map((x): Omit<GeneratedEdge, 'edgeId'> => ({
  allowsVehicles: true,
  coordinates: [
    [WEST + x * SPAN, SOUTH + SPAN + 0.002],
    [WEST + x * SPAN, SOUTH + SPAN + 0.004],
  ],
}));

/** Feature_Indexes with crossing, interior and exterior edges, and at least one drivable interior edge. */
const scenario = fc
  .tuple(
    fc.array(crossingEdge, { minLength: 0, maxLength: 24 }),
    fc.array(insideEdge, { maxLength: 6 }),
    fc.array(outsideEdge, { maxLength: 4 }),
  )
  .map(([crossing, inside, outside]) => {
    const edges: GeneratedEdge[] = [
      {
        edgeId: 'anchor',
        allowsVehicles: true,
        coordinates: [
          [WEST + 0.002, SOUTH + 0.002],
          [WEST + 0.003, SOUTH + 0.003],
        ],
      },
      ...[...crossing, ...inside, ...outside].map((edge, i) => ({
        ...edge,
        edgeId: `e${String(i)}`,
      })),
    ];
    return { edges, featureIndex: buildFeatureIndex('net-default', edges, [], INDEX_BBOX) };
  });

function validate(featureIndex: ReturnType<typeof buildFeatureIndex>, zones: unknown) {
  return validateZones({
    zones,
    studyArea: BOX,
    networkIdIndex: {
      schemaVersion: '1.0.0',
      networkRevisionId: 'net-default',
      edgeIds: featureIndex.edges.map((e) => e.edgeId),
      junctionIds: [],
      signalizedJunctionIds: [],
      transitStopIds: [],
      transitRouteIds: [],
    },
    featureIndex,
    gatewayToleranceMeters: 15,
  });
}

describe('Default_Zone_Set_Builder', () => {
  it('Property 30.18: output validates, rebuilds byte-identically and groups each crossing edge exactly once — Validates: Requirements 30.18', () => {
    fc.assert(
      fc.property(scenario, ({ featureIndex }) => {
        const first = buildDefaultZoneSet({ featureIndex, studyArea: BOX });
        const second = buildDefaultZoneSet({ featureIndex, studyArea: BOX });
        // Byte-identical rebuild, including the TAZ text.
        expect(JSON.stringify(first)).toBe(JSON.stringify(second));
        const result = validate(featureIndex, first.zones);
        expect(result).toMatchObject({ ok: true });
        if (!result.ok) return;
        const again = validate(featureIndex, second.zones);
        expect(again).toMatchObject({ ok: true });
        if (!again.ok) return;
        expect(writeTaz(again.zones)).toBe(writeTaz(result.zones));
        expect(result.zones.length).toBeLessThanOrEqual(MAX_ZONES);
        const box = boxExtent(BOX);
        const outside = (p: Position): boolean =>
          p[0] < box.west || p[0] > box.east || p[1] < box.south || p[1] > box.north;
        const expected = gatewayCandidateEdges(featureIndex, BOX, 15)
          .filter((e) => {
            const a = e.coordinates[0] as Position;
            const b = e.coordinates[e.coordinates.length - 1] as Position;
            return e.allowsVehicles && outside(a) !== outside(b);
          })
          .map((e) => e.edgeId)
          .sort();
        const listed = first.gatewayEdges.map((g) => g.edgeId).sort();
        expect(listed).toEqual(expected);
        expect(new Set(listed).size).toBe(listed.length); // exactly one Surrounding_Zone each
        const grouped = result.zones
          .filter((z) => z.kind === 'SURROUNDING')
          .flatMap((z) => z.gatewayEdgeIds)
          .sort();
        expect(grouped).toEqual(expected);
        for (const gateway of first.gatewayEdges) {
          const edge = featureIndex.edges.find((e) => e.edgeId === gateway.edgeId);
          const startsOutside = outside(edge?.coordinates[0] as Position);
          expect(gateway.direction).toBe(startsOutside ? 'IN' : 'OUT');
        }
      }),
    );
  });

  it('gives the Internal_Zone alone when the network has no Gateway_Edge', () => {
    const edges: GeneratedEdge[] = [
      {
        edgeId: 'anchor',
        allowsVehicles: true,
        coordinates: [
          [WEST + 0.002, SOUTH + 0.002],
          [WEST + 0.003, SOUTH + 0.003],
        ],
      },
    ];
    const built = buildDefaultZoneSet({
      featureIndex: buildFeatureIndex('net-default', edges, [], INDEX_BBOX),
      studyArea: BOX,
    });
    expect(built.zones.features).toHaveLength(1);
    expect(built.gatewayEdges).toEqual([]);
  });

  it('starts a new group when the gap exceeds 150 m and splits IN from OUT by endpoint', () => {
    const near: GeneratedEdge = {
      edgeId: 'a',
      allowsVehicles: true,
      coordinates: [
        [WEST + 0.001, SOUTH + SPAN + 0.0008],
        [WEST + 0.001, SOUTH + SPAN - 0.0008],
      ],
    };
    const close: GeneratedEdge = {
      edgeId: 'b',
      allowsVehicles: true,
      coordinates: [
        [WEST + 0.0015, SOUTH + SPAN - 0.0008],
        [WEST + 0.0015, SOUTH + SPAN + 0.0008],
      ],
    };
    const far: GeneratedEdge = {
      edgeId: 'c',
      allowsVehicles: true,
      coordinates: [
        [WEST + 0.005, SOUTH + SPAN + 0.0008],
        [WEST + 0.005, SOUTH + SPAN - 0.0008],
      ],
    };
    const anchor: GeneratedEdge = {
      edgeId: 'anchor',
      allowsVehicles: true,
      coordinates: [
        [WEST + 0.002, SOUTH + 0.002],
        [WEST + 0.003, SOUTH + 0.003],
      ],
    };
    const built = buildDefaultZoneSet({
      featureIndex: buildFeatureIndex('net-default', [anchor, near, close, far], [], INDEX_BBOX),
      studyArea: BOX,
    });
    expect(built.gatewayEdges).toEqual([
      { edgeId: 'a', zoneId: 'zone-gw-north-1', direction: 'IN' },
      { edgeId: 'b', zoneId: 'zone-gw-north-1', direction: 'OUT' },
      { edgeId: 'c', zoneId: 'zone-gw-north-2', direction: 'IN' },
    ]);
  });
});
