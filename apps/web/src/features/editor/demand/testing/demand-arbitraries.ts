// Generators for the demand properties. Bounded by the contract limits, so a property never builds a
// payload the contract rejects for size alone (testing.md).
import {
  VEHICLE_CLASSES,
  type CreateDemandBuildRequest,
  type OdCell,
  type TimeProfile,
  type TrafficInput,
  type VehicleClass,
  type ZoneSet,
} from '@simtj/contracts';
import fc from 'fast-check';

/** Two zones, as in the shared `valid` fixture: an internal one and a surrounding one. */
export const ZONE_SET: ZoneSet = {
  schemaVersion: '1.0.0',
  zoneSetRevisionId: 'zones-0001',
  networkRevisionId: 'net-0001',
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-117.03, 32.53],
            [-117.01, 32.53],
            [-117.01, 32.54],
            [-117.03, 32.54],
            [-117.03, 32.53],
          ],
        ],
      },
      properties: {
        zoneId: 'zone-centro',
        name: 'Zona Centro',
        kind: 'INTERNAL',
        gatewayEdgeIds: [],
        sourceEdgeIds: ['e-100'],
        sinkEdgeIds: ['e-101'],
      },
    },
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-117.04, 32.5],
            [-117.02, 32.5],
            [-117.02, 32.52],
            [-117.04, 32.52],
            [-117.04, 32.5],
          ],
        ],
      },
      properties: {
        zoneId: 'zone-otay',
        name: 'Otay',
        kind: 'SURROUNDING',
        gatewayEdgeIds: ['gw-1', 'gw-2'],
        sourceEdgeIds: ['gw-1'],
        sinkEdgeIds: ['gw-2'],
      },
    },
  ],
};

export const BASE_INPUTS: readonly TrafficInput[] = [
  { edgeId: 'gw-1', zoneId: 'zone-otay', direction: 'SOURCE' },
  { edgeId: 'gw-2', zoneId: 'zone-otay', direction: 'SINK' },
];

/** Classes the OD table offers: no `bus` (not a class) and no `bicycle` (P1, off by default). */
export const OFFERED_CLASSES: readonly VehicleClass[] = VEHICLE_CLASSES.filter(
  (c) => c !== 'bicycle',
);

const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['zone-centro', 'zone-centro'],
  ['zone-centro', 'zone-otay'],
  ['zone-otay', 'zone-centro'],
];

export const arbCell: fc.Arbitrary<OdCell> = fc
  .record({
    pair: fc.constantFrom(...PAIRS),
    vehicleClass: fc.constantFrom(...OFFERED_CLASSES),
    vehiclesPerHour: fc.integer({ min: 0, max: 10_000 }),
  })
  .map(({ pair, vehicleClass, vehiclesPerHour }) => ({
    originZoneId: pair[0],
    destinationZoneId: pair[1],
    vehicleClass,
    vehiclesPerHour,
  }));

/** Distinct OD keys, as the contract requires. */
export const arbCells: fc.Arbitrary<OdCell[]> = fc.uniqueArray(arbCell, {
  maxLength: 12,
  selector: (c) => `${c.originZoneId}|${c.destinationZoneId}|${c.vehicleClass}`,
});

/** A window of 1 to 3 hours on a whole-minute start, sliced evenly, shares adding up to 1. */
export const arbTimeProfile: fc.Arbitrary<TimeProfile> = fc
  .record({
    startMinutes: fc.integer({ min: 0, max: 20 * 60 }),
    hours: fc.integer({ min: 1, max: 3 }),
    sliceSeconds: fc.constantFrom(900, 1800, 3600),
  })
  .map(({ startMinutes, hours, sliceSeconds }) => {
    const startSeconds = startMinutes * 60;
    const count = (hours * 3600) / sliceSeconds;
    return {
      timeWindow: { startSeconds, endSeconds: startSeconds + hours * 3600 },
      sliceSeconds,
      sliceShares: Array.from({ length: count }, () => 1 / count),
    };
  });

export const arbValidRequest: fc.Arbitrary<CreateDemandBuildRequest> = fc
  .record({
    cells: arbCells,
    timeProfile: arbTimeProfile,
    seed: fc.integer({ min: 0, max: 2_147_483_647 }),
  })
  .map(({ cells, timeProfile, seed }) => ({
    zoneSetRevisionId: 'zones-0001',
    trafficInputs: BASE_INPUTS.map((i) => ({ ...i })),
    odMatrix: cells,
    timeProfile,
    seed,
  }));
