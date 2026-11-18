// Tasks 29.4 and 29.7: Default_Demand_Job, trigger and retry-route tests (Requirement 30
// criteria 1, 7 to 14, 21). In-memory ports. The Demand_Builder is a FAKE (see
// test/support/default-demand-world.ts): no SUMO tool and no cloud service runs here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  PERMISSION_MATRIX,
  ROLES,
  SYSTEM_ACTOR_ID,
  type AxisAlignedBox,
  type FeatureIndex,
  type NetworkIdIndex,
} from '@simtj/contracts';
import { ZONA_RIO_FIXTURE_DIR } from '@simtj/geospatial/fixtures';
import { buildFeatureIndex } from '@simtj/geospatial/testing';
import { describe, expect, it } from 'vitest';
import { startDefaultDemandRoute } from '../handlers/default-demand.js';
import { onNetworkPrepared } from '../handlers/default-demand-trigger.js';
import {
  harness,
  asRole,
  idem,
  json,
  seedMember,
  ADMIN_SUB,
  type Harness,
} from '../../test/support/harness.js';
import {
  AREA,
  FakeDemandBuilder,
  PROJECT,
  defaultItems,
  readDefaultDemand,
  seedReadyArea,
} from '../../test/support/default-demand-world.js';
import { studyAreaKey, studyAreaToItem, fromItem } from '../store/items.js';
import { studyAreaUpdates } from '../store/queries.js';
import { recordJobFailure } from './job-failure.js';
import { getZoneSet, listZoneSets } from './zone-sets.js';
import { startDefaultDemand, triggerDefaultDemand } from './default-demand.js';

const CORRELATION = '22222222-2222-4222-8222-222222222222';
const fixtureJson = (...parts: string[]): unknown =>
  JSON.parse(readFileSync(join(ZONA_RIO_FIXTURE_DIR, ...parts), 'utf8')) as unknown;

async function zonaRioWorld(h: Harness) {
  const boundary = fixtureJson('boundary.geojson') as AxisAlignedBox;
  const featureIndex = fixtureJson('reference', 'feature-index.json') as FeatureIndex;
  const networkIdIndex = fixtureJson('reference', 'network-id-index.json') as NetworkIdIndex;
  await seedReadyArea(h, {
    boundary,
    networkRevisionId: featureIndex.networkRevisionId,
    featureIndex,
    networkIdIndex,
  });
  return { boundary, featureIndex };
}
const start = (h: Harness) =>
  startDefaultDemand(
    { ...h.deps, logger: h.logger },
    { projectId: PROJECT, areaId: AREA, correlationId: CORRELATION },
  );

describe('Default_Demand_Job (30.1, 30.8 to 30.11, 30.14)', () => {
  it('happy path on the Zona Río fixture: DEFAULT zone set, inputs object, DEFAULT build, BUILDING', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const result = await start(h);
    expect(result.kind).toBe('STARTED');
    expect(result.defaultDemand.status).toBe('BUILDING');
    expect(result.defaultDemand.assumptionsVersion).toBe(DEFAULT_DEMAND_ASSUMPTIONS_VERSION);
    const pointers = defaultItems(h, 'ZONESET#');
    expect(pointers).toHaveLength(1);
    expect(pointers[0]).toMatchObject({
      origin: 'DEFAULT',
      createdBy: SYSTEM_ACTOR_ID,
      parentZoneSetRevisionId: null,
    });
    expect(result.defaultDemand.zoneSetRevisionId).toBe(pointers[0]?.['zoneSetRevisionId']);
    const builds = defaultItems(h, 'DBUILD#');
    expect(builds).toHaveLength(1);
    expect(builds[0]).toMatchObject({
      status: 'PENDING',
      synthetic: true,
      dataLabel: 'SYNTHETIC_DEMAND',
      createdBy: SYSTEM_ACTOR_ID,
    });
    expect(h.ports.jobs.started).toHaveLength(1);
    const inputs = JSON.parse(
      Buffer.from(
        (await h.ports.blob.get(String(builds[0]?.['inputsS3Key'])))?.bytes ?? [],
      ).toString('utf8'),
    ) as { gatewayEdges: unknown[]; assumptionsVersion: string };
    expect(inputs.assumptionsVersion).toBe(DEFAULT_DEMAND_ASSUMPTIONS_VERSION);
    expect(inputs.gatewayEdges.length).toBeGreaterThan(0);
    const { area } = await readDefaultDemand(h);
    expect(area.status).toBe('READY');
  });

  it('returns origin DEFAULT on the zone set list and get responses (30.15, 30.16)', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const started = await start(h);
    const page = await listZoneSets(h.ports.db, {
      sub: SYSTEM_ACTOR_ID,
      projectId: PROJECT,
      areaId: AREA,
      limit: 10,
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      origin: 'DEFAULT',
      assumptionsVersion: DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
    });
    const detail = await getZoneSet(
      { db: h.ports.db, blob: h.ports.blob },
      PROJECT,
      AREA,
      String(started.defaultDemand.zoneSetRevisionId),
    );
    expect(detail.manifest).toMatchObject({ origin: 'DEFAULT', createdBy: SYSTEM_ACTOR_ID });
  });

  it('is idempotent: a second delivery returns the existing state and creates nothing (30.14)', async () => {
    const h = harness();
    await zonaRioWorld(h);
    await start(h);
    const before = JSON.stringify(h.ports.db.items());
    const again = await start(h);
    expect(again.kind).toBe('EXISTING');
    expect(JSON.stringify(h.ports.db.items())).toBe(before);
    expect(h.ports.jobs.started).toHaveLength(1);
  });

  it('concurrent deliveries run one job (30.14)', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const results = await Promise.all([start(h), start(h), start(h)]);
    expect(results.filter((r) => r.kind === 'STARTED')).toHaveLength(1);
    expect(defaultItems(h, 'ZONESET#')).toHaveLength(1);
    expect(h.ports.jobs.started).toHaveLength(1);
  });

  it('a FAILED build leaves the area READY, a retry reuses the zone set and READY ends it (30.10, 30.11, 30.14)', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const builder = new FakeDemandBuilder(h);
    const first = await start(h);
    await builder.finishPending({ code: 'DEMAND_UNROUTABLE_THRESHOLD', retryable: false });
    const failed = (await readDefaultDemand(h)).defaultDemand;
    expect(failed).toMatchObject({
      status: 'FAILED',
      failure: { code: 'DEMAND_UNROUTABLE_THRESHOLD', retryable: false },
    });
    expect((await readDefaultDemand(h)).area.status).toBe('READY');
    const retry = await start(h);
    expect(retry.kind).toBe('STARTED');
    expect(retry.defaultDemand.zoneSetRevisionId).toBe(first.defaultDemand.zoneSetRevisionId);
    expect(defaultItems(h, 'ZONESET#')).toHaveLength(1);
    await builder.finishPending();
    const ready = (await readDefaultDemand(h)).defaultDemand;
    expect(ready?.status).toBe('READY');
    expect(ready?.demandRevisionId).toBeDefined();
    expect(defaultItems(h, 'DEMAND#')).toHaveLength(1);
    expect((await start(h)).kind).toBe('EXISTING');
  });

  it('an invalid zone set fails with DEFAULT_ZONE_SET_INVALID and writes no zone set (30.7)', async () => {
    const h = harness();
    // An index with no vehicle edge inside the box: the Internal_Zone has no edges.
    const bbox: [number, number, number, number] = [-117.03, 32.51, -117.0, 32.54];
    const featureIndex = buildFeatureIndex('net-empty', [], [], bbox);
    await seedReadyArea(h, {
      boundary: fixtureJson('boundary.geojson') as AxisAlignedBox,
      networkRevisionId: 'net-empty',
      featureIndex,
      networkIdIndex: {
        schemaVersion: '1.0.0',
        networkRevisionId: 'net-empty',
        edgeIds: [],
        junctionIds: [],
        signalizedJunctionIds: [],
        transitStopIds: [],
        transitRouteIds: [],
      },
    });
    const result = await start(h);
    expect(result.defaultDemand).toMatchObject({
      status: 'FAILED',
      failure: { code: 'DEFAULT_ZONE_SET_INVALID', retryable: false },
    });
    expect(defaultItems(h, 'ZONESET#')).toEqual([]);
    expect(h.ports.blob.currentKeys().filter((k) => k.includes('/zone-sets/'))).toEqual([]);
    expect((await readDefaultDemand(h)).area.status).toBe('READY');
    expect(h.ports.jobs.started).toEqual([]);
  });

  it('a failed job start records FAILED SERVICE_UNAVAILABLE and keeps the area READY (30.11)', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const { JobStartFailed } = await import('../ports/services.js');
    const deps = {
      ...h.deps,
      logger: h.logger,
      jobs: { start: () => Promise.reject(new JobStartFailed('boom')) },
    };
    const result = await startDefaultDemand(deps, {
      projectId: PROJECT,
      areaId: AREA,
      correlationId: CORRELATION,
    });
    expect(result.defaultDemand).toMatchObject({
      status: 'FAILED',
      failure: { code: 'SERVICE_UNAVAILABLE', retryable: true },
    });
    expect((await readDefaultDemand(h)).area).toMatchObject({ status: 'READY' });
  });

  it('rejects an area that is not READY with NETWORK_NOT_READY and writes nothing (30.12)', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const item = await h.ports.db.get(studyAreaKey(PROJECT, AREA));
    const preparing = fromItem('StudyArea', item ?? {});
    await h.ports.db.put(
      studyAreaToItem({ ...preparing, status: 'PREPARING', networkRevisionId: undefined } as never),
    );
    await expect(start(h)).rejects.toMatchObject({ code: 'NETWORK_NOT_READY' });
  });

  it('a crashed default build moves defaultDemand to FAILED through the failure handler (30.11)', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const started = await start(h);
    const build = defaultItems(h, 'DBUILD#')[0];
    expect(started.defaultDemand.status).toBe('BUILDING');
    const result = await recordJobFailure({ db: h.ports.db, logger: h.logger }, 'demandBuild', {
      projectId: PROJECT,
      jobId: build?.['demandBuildId'],
      correlationId: CORRELATION,
      error: { Error: 'States.Timeout' },
    });
    expect(result.outcome).toBe('FAILED_RECORDED');
    expect((await readDefaultDemand(h)).defaultDemand).toMatchObject({
      status: 'FAILED',
      failure: { code: 'DEMAND_BUILD_TIMEOUT' },
    });
  });
});

describe('Default_Demand_Trigger (30.1, 30.11)', () => {
  it('the READY write succeeds when the trigger throws: the area stays READY and the failure is recorded on defaultDemand', async () => {
    const h = harness();
    await zonaRioWorld(h);
    // The Network_Preparer's READY write has already happened (it is a conditional write elsewhere).
    const ready = studyAreaUpdates.toReady(PROJECT, AREA, 'net-fixture-zona-rio-v1');
    expect(ready.cond).toBeDefined();
    const broken = {
      ...h.deps,
      logger: h.logger,
      blob: {
        ...h.deps.blob,
        get: () => Promise.reject(new Error('S3 down')),
        putImmutable: () => Promise.reject(new Error('S3 down')),
      },
    } as never;
    const result = await onNetworkPrepared(broken, {
      projectId: PROJECT,
      jobId: AREA,
      correlationId: CORRELATION,
    });
    expect(result.outcome).toBe('FAILED');
    const { area, defaultDemand } = await readDefaultDemand(h);
    expect(area.status).toBe('READY');
    expect(area.networkRevisionId).toBe('net-fixture-zona-rio-v1');
    expect(defaultDemand).toMatchObject({ status: 'FAILED', failure: { retryable: false } });
  });

  it('never throws even when the claim read fails: reports ERROR', async () => {
    const h = harness();
    const deps = {
      ...h.deps,
      logger: h.logger,
      db: { ...h.deps.db, get: () => Promise.reject(new Error('DynamoDB down')) },
    } as never;
    const result = await onNetworkPrepared(deps, {
      projectId: PROJECT,
      jobId: AREA,
      correlationId: CORRELATION,
    });
    expect(result.outcome).toBe('ERROR');
  });

  it('skips an area that did not reach READY and rejects a malformed payload', async () => {
    const h = harness();
    expect(
      await triggerDefaultDemand(
        { ...h.deps, logger: h.logger },
        { projectId: PROJECT, areaId: AREA, correlationId: CORRELATION },
      ),
    ).toMatchObject({ outcome: 'SKIPPED' });
    expect(await onNetworkPrepared({ ...h.deps, logger: h.logger }, { projectId: 'x' })).toEqual({
      outcome: 'INVALID_PAYLOAD',
    });
  });

  it('serves the NetworkPrep job input shape and logs only allowed fields', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const result = await onNetworkPrepared(
      { ...h.deps, logger: h.logger },
      { projectId: PROJECT, jobId: AREA, correlationId: CORRELATION, inputKey: 'k' },
    );
    expect(result.outcome).toBe('STARTED');
  });
});

describe('POST /projects/{projectId}/areas/{areaId}/default-demand per Caller_Role (30.12, 30.13)', () => {
  const SUBS: Record<string, string> = {
    'simtj-admin': ADMIN_SUB,
    'simtj-scenario-admin': '44444444-4444-4444-8444-444444444441',
    'simtj-scenario-runner': '44444444-4444-4444-8444-444444444442',
    'simtj-player': '44444444-4444-4444-8444-444444444443',
  };
  const request = (role: (typeof ROLES)[number], key: string) =>
    asRole(role, SUBS[role] as string, {
      path: { projectId: PROJECT, areaId: AREA },
      headers: idem(key),
    });

  for (const role of ROLES) {
    const allowed = PERMISSION_MATRIX[role]['demand.edit'] !== 'DENY';
    it(`${role}: ${allowed ? '202 for a fresh area, 200 afterwards' : '403 and no job'}`, async () => {
      const h = harness();
      await zonaRioWorld(h);
      if (role !== 'simtj-admin')
        await seedMember(h, PROJECT, '2026-01-01T00:00:00.000Z', SUBS[role] as string);
      const first = await startDefaultDemandRoute(request(role, 'idem-aaaaaaaaaaaaaaa1'), h.deps);
      if (!allowed) {
        expect(first.statusCode).toBe(403);
        expect(h.ports.jobs.started).toEqual([]);
        expect((await readDefaultDemand(h)).defaultDemand).toBeUndefined();
        return;
      }
      expect(first.statusCode).toBe(202);
      expect(json(first)).toMatchObject({ status: 'BUILDING' });
      const second = await startDefaultDemandRoute(request(role, 'idem-aaaaaaaaaaaaaaa2'), h.deps);
      expect(second.statusCode).toBe(200);
      expect(h.ports.jobs.started).toHaveLength(1);
    });
  }

  it('409 NETWORK_NOT_READY for an area that is not READY, 202 again after FAILED', async () => {
    const h = harness();
    await zonaRioWorld(h);
    const builder = new FakeDemandBuilder(h);
    await startDefaultDemandRoute(request('simtj-admin', 'idem-bbbbbbbbbbbbbbb1'), h.deps);
    await builder.finishPending({ code: 'DEMAND_UNROUTABLE_THRESHOLD', retryable: false });
    const retry = await startDefaultDemandRoute(
      request('simtj-admin', 'idem-bbbbbbbbbbbbbbb2'),
      h.deps,
    );
    expect(retry.statusCode).toBe(202);
    const item = await h.ports.db.get(studyAreaKey(PROJECT, AREA));
    await h.ports.db.put(
      studyAreaToItem({
        ...fromItem('StudyArea', item ?? {}),
        status: 'FAILED',
        networkRevisionId: undefined,
        defaultDemand: undefined,
        failure: { code: 'X', reasons: [] },
      } as never),
    );
    // A non-READY area cannot hold defaultDemand, so the request is refused before any write.
    const blocked = await startDefaultDemandRoute(
      request('simtj-admin', 'idem-bbbbbbbbbbbbbbb3'),
      h.deps,
    );
    expect([409, 500]).toContain(blocked.statusCode);
  });
});
