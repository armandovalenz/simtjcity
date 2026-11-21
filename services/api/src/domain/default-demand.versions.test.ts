// The default-demand job is explicit about `assumptionsVersion` (3d-sumo-scene task 5.3,
// Requirement 14.3). Both published versions work side by side, whatever the Contract constant
// `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` currently names, so flipping the constant to
// `DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT` needs no change here. In-memory ports; the
// Demand_Builder is a FAKE (see test/support/default-demand-world.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT,
  defaultDemandIdempotencyKey,
  type AxisAlignedBox,
  type FeatureIndex,
  type NetworkIdIndex,
} from '@simtj/contracts';
import { ZONA_RIO_FIXTURE_DIR } from '@simtj/geospatial/fixtures';
import { describe, expect, it } from 'vitest';
import { harness, type Harness } from '../../test/support/harness.js';
import {
  AREA,
  PROJECT,
  defaultItems,
  readDefaultDemand,
  seedReadyArea,
} from '../../test/support/default-demand-world.js';
import { defaultZoneSetRevisionId, startDefaultDemand } from './default-demand.js';

const V1_0_0 = 'default-demand-1.0.0';
const V1_1_0 = 'default-demand-1.1.0';
const CORRELATION = '33333333-3333-4333-8333-333333333333';

const fixtureJson = (...parts: string[]): unknown =>
  JSON.parse(readFileSync(join(ZONA_RIO_FIXTURE_DIR, ...parts), 'utf8')) as unknown;

async function world(h: Harness): Promise<string> {
  const featureIndex = fixtureJson('reference', 'feature-index.json') as FeatureIndex;
  await seedReadyArea(h, {
    boundary: fixtureJson('boundary.geojson') as AxisAlignedBox,
    networkRevisionId: featureIndex.networkRevisionId,
    featureIndex,
    networkIdIndex: fixtureJson('reference', 'network-id-index.json') as NetworkIdIndex,
  });
  return featureIndex.networkRevisionId;
}

const startAs = (h: Harness, assumptionsVersion: string) =>
  startDefaultDemand(
    { ...h.deps, logger: h.logger },
    { projectId: PROJECT, areaId: AREA, correlationId: CORRELATION, assumptionsVersion },
  );

describe('default demand per assumptionsVersion', () => {
  it('the contract constants name the two published versions', () => {
    expect(DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT).toBe(V1_1_0);
    expect([V1_0_0, V1_1_0]).toContain(DEFAULT_DEMAND_ASSUMPTIONS_VERSION);
  });

  it.each([V1_0_0, V1_1_0])(
    'stamps %s on the area, zone set, inputs object and build item',
    async (version) => {
      const h = harness();
      const networkRevisionId = await world(h);
      const result = await startAs(h, version);
      expect(result.kind).toBe('STARTED');
      expect(result.defaultDemand).toMatchObject({
        status: 'BUILDING',
        assumptionsVersion: version,
      });
      expect(result.defaultDemand.zoneSetRevisionId).toBe(
        defaultZoneSetRevisionId(
          defaultDemandIdempotencyKey({ networkRevisionId, assumptionsVersion: version }),
        ),
      );
      expect(defaultItems(h, 'ZONESET#')[0]).toMatchObject({
        origin: 'DEFAULT',
        assumptionsVersion: version,
      });
      const build = defaultItems(h, 'DBUILD#')[0];
      expect(build).toMatchObject({
        origin: 'DEFAULT',
        assumptionsVersion: version,
        synthetic: true,
        dataLabel: 'SYNTHETIC_DEMAND',
      });
      const inputs = JSON.parse(
        Buffer.from((await h.ports.blob.get(String(build?.['inputsS3Key'])))?.bytes ?? []).toString(
          'utf8',
        ),
      ) as { assumptionsVersion: string };
      expect(inputs.assumptionsVersion).toBe(version);
      expect((await readDefaultDemand(h)).area.defaultDemand?.assumptionsVersion).toBe(version);
    },
  );

  it('the two versions use different idempotency keys and zone set revisions', async () => {
    const h = harness();
    const networkRevisionId = await world(h);
    const key = (assumptionsVersion: string): string =>
      defaultDemandIdempotencyKey({ networkRevisionId, assumptionsVersion });
    expect(key(V1_0_0)).not.toBe(key(V1_1_0));
    expect(defaultZoneSetRevisionId(key(V1_0_0))).not.toBe(defaultZoneSetRevisionId(key(V1_1_0)));
  });

  it('repeating a start for the same version is idempotent and a new version is a new claim', async () => {
    const h = harness();
    await world(h);
    await startAs(h, V1_0_0);
    expect((await startAs(h, V1_0_0)).kind).toBe('EXISTING');
    const next = await startAs(h, V1_1_0);
    expect(next.kind).toBe('STARTED');
    expect(next.defaultDemand.assumptionsVersion).toBe(V1_1_0);
    // The 1.0.0 zone set and build stay: nothing is overwritten (immutable artifacts).
    const versions = defaultItems(h, 'ZONESET#').map((item) => item['assumptionsVersion']);
    expect(versions.sort()).toEqual([V1_0_0, V1_1_0]);
  });
});
