// Task 29.6: model-based property test of the Default_Demand_Trigger (Requirement 30.19).
// In-memory DynamoDB and S3 model; the Demand_Builder is a FAKE (test/support/default-demand-world.ts).
import {
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  type AxisAlignedBox,
  type FeatureIndex,
  type NetworkIdIndex,
} from '@simtj/contracts';
import { buildFeatureIndex } from '@simtj/geospatial/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AREA,
  FakeDemandBuilder,
  PROJECT,
  defaultItems,
  readDefaultDemand,
  seedReadyArea,
} from '../../test/support/default-demand-world.js';
import { harness, type Harness } from '../../test/support/harness.js';
import { startDefaultDemand, triggerDefaultDemand } from './default-demand.js';

const WEST = -117.0;
const SOUTH = 32.5;
const SPAN = 0.006;
const BOUNDARY: AxisAlignedBox = {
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
const EDGES = [
  {
    edgeId: 'inner',
    allowsVehicles: true,
    coordinates: [
      [WEST + 0.002, SOUTH + 0.002],
      [WEST + 0.003, SOUTH + 0.003],
    ] as [number, number][],
  },
  {
    edgeId: 'in-n',
    allowsVehicles: true,
    coordinates: [
      [WEST + 0.003, SOUTH + SPAN + 0.0008],
      [WEST + 0.003, SOUTH + SPAN - 0.0008],
    ] as [number, number][],
  },
  {
    edgeId: 'out-e',
    allowsVehicles: true,
    coordinates: [
      [WEST + SPAN - 0.0008, SOUTH + 0.003],
      [WEST + SPAN + 0.0008, SOUTH + 0.003],
    ] as [number, number][],
  },
];
const INDEX: FeatureIndex = buildFeatureIndex(
  'net-prop',
  EDGES,
  [],
  [WEST - 0.01, SOUTH - 0.01, WEST + 0.016, SOUTH + 0.016],
);
const ID_INDEX: NetworkIdIndex = {
  schemaVersion: '1.0.0',
  networkRevisionId: 'net-prop',
  edgeIds: EDGES.map((e) => e.edgeId),
  junctionIds: [],
  signalizedJunctionIds: [],
  transitStopIds: [],
  transitRouteIds: [],
};

type Command =
  | 'trigger'
  | 'triggerTwice'
  | 'retryRequest'
  | 'builderSucceeds'
  | 'builderFails'
  | 'triggerAfterJobStartFailure';
const commands = fc.array(
  fc.constantFrom<Command>(
    'trigger',
    'triggerTwice',
    'retryRequest',
    'builderSucceeds',
    'builderFails',
    'triggerAfterJobStartFailure',
  ),
  { minLength: 1, maxLength: 14 },
);

async function check(h: Harness): Promise<void> {
  const { area, defaultDemand } = await readDefaultDemand(h);
  // The study area stays READY on the same network revision throughout.
  expect(area.status).toBe('READY');
  expect(area.networkRevisionId).toBe('net-prop');
  // At most one default zone set revision and one default demand revision per key.
  const zoneSets = defaultItems(h, 'ZONESET#');
  const demands = defaultItems(h, 'DEMAND#');
  expect(zoneSets.length).toBeLessThanOrEqual(1);
  expect(demands.length).toBeLessThanOrEqual(1);
  // READY only when both exist and the Demand_Pointer is READY.
  if (defaultDemand?.status === 'READY') {
    expect(zoneSets).toHaveLength(1);
    expect(demands).toHaveLength(1);
    expect(demands[0]?.['status']).toBe('READY');
    expect(defaultDemand.zoneSetRevisionId).toBe(zoneSets[0]?.['zoneSetRevisionId']);
    expect(defaultDemand.demandRevisionId).toBe(demands[0]?.['demandRevisionId']);
  }
  // A recorded zone set is never a second one.
  if (defaultDemand?.zoneSetRevisionId !== undefined) {
    expect(defaultDemand.zoneSetRevisionId).toBe(zoneSets[0]?.['zoneSetRevisionId']);
  }
}

describe('Default_Demand_Trigger idempotency model', () => {
  it('Property 30.19: deliveries, retries and requests keep at most one default zone set and demand revision, READY only with both, area READY — Validates: Requirements 30.19', async () => {
    await fc.assert(
      fc.asyncProperty(commands, async (sequence) => {
        const h = harness();
        await seedReadyArea(h, {
          boundary: BOUNDARY,
          networkRevisionId: 'net-prop',
          featureIndex: INDEX,
          networkIdIndex: ID_INDEX,
        });
        const builder = new FakeDemandBuilder(h);
        const input = {
          projectId: PROJECT,
          areaId: AREA,
          correlationId: '22222222-2222-4222-8222-222222222222',
        };
        const deps = { ...h.deps, logger: h.logger };
        for (const command of sequence) {
          switch (command) {
            case 'trigger':
              await triggerDefaultDemand(deps, input);
              break;
            case 'triggerTwice':
              await Promise.all([
                triggerDefaultDemand(deps, input),
                triggerDefaultDemand(deps, input),
              ]);
              break;
            case 'retryRequest':
              await startDefaultDemand(deps, input);
              break;
            case 'builderSucceeds':
              await builder.finishPending();
              break;
            case 'builderFails':
              await builder.finishPending({
                code: 'DEMAND_UNROUTABLE_THRESHOLD',
                retryable: false,
              });
              break;
            case 'triggerAfterJobStartFailure': {
              const { JobStartFailed } = await import('../ports/services.js');
              await triggerDefaultDemand(
                { ...deps, jobs: { start: () => Promise.reject(new JobStartFailed('boom')) } },
                input,
              );
              break;
            }
          }
          await check(h);
        }
        // The key is `default-demand:{networkRevisionId}:{assumptionsVersion}`: the version is the contract's.
        const final = (await readDefaultDemand(h)).defaultDemand;
        if (final !== undefined)
          expect(final.assumptionsVersion).toBe(DEFAULT_DEMAND_ASSUMPTIONS_VERSION);
      }),
    );
  });
});
