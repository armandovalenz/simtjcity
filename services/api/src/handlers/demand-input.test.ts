// Task 17.3: unit and handler tests for demand inputs and the demand switch
// (Requirements 27.3, 27.4, 27.5, 27.8, 27.16, 27.17). In-memory ports only.
import {
  demandBuildInputsKey,
  networkIdIndexKey,
  networkRoadsKey,
  type StudyArea,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  asAdmin,
  harness,
  idem,
  json,
  seedProject,
  type Harness,
} from '../../test/support/harness.js';
import { createScenario } from '../domain/versions.js';
import type { ApiEvent, Deps } from '../http/pipeline.js';
import { JobStartFailed, type Jobs } from '../ports/services.js';
import {
  demandBuildKey,
  projectPk,
  studyAreaToItem,
  zoneSetPointerToItem,
} from '../store/items.js';
import {
  createDemandBuildRoute,
  getDemandBuildRoute,
  getDemandRevisionRoute,
  listDemandRevisionsRoute,
} from './demand-input.js';
import { demandSwitchRoute } from './version.js';

const PROJECT = 'prj-01aaaa';
const OTHER_PROJECT = 'prj-01bbbb';
const AREA = 'area-01aaaa';
const NET = 'net-01aaaa';
const OTHER_NET = 'net-01bbbb';
const ZONES = 'zones-01aaaa';
const FOREIGN_ZONES = 'zones-01bbbb';
const MISSING_ZONES = 'zones-01zzzz';
const DEMAND = 'demand-01aaaa';
const DEMAND_2 = 'demand-01cccc';
const FOREIGN_DEMAND = 'demand-01bbbb';
const T0 = '2026-01-01T00:00:00.000Z';
const JSON_TYPE = 'application/json';
const enc = (value: unknown): Uint8Array => Buffer.from(JSON.stringify(value), 'utf8');

const area: StudyArea = {
  schemaVersion: '1.0.0',
  areaId: AREA,
  projectId: PROJECT,
  name: 'Zona Rio',
  boundary: {
    type: 'Polygon',
    coordinates: [
      [
        [-117.03, 32.52],
        [-117.01, 32.52],
        [-117.01, 32.53],
        [-117.03, 32.53],
        [-117.03, 32.52],
      ],
    ],
  },
  bboxWgs84: [-117.03, 32.52, -117.01, 32.53],
  boundaryS3Key: `projects/${PROJECT}/areas/${AREA}/boundary.geojson`,
  status: 'READY',
  networkRevisionId: NET,
};

const demandPointer = (
  projectId: string,
  id: string,
  networkRevisionId: string,
  zoneSetRevisionId: string,
) => ({
  PK: projectPk(projectId),
  SK: `DEMAND#${id}`,
  ProjectItemsPK: `PROJECTITEMS#${projectId}`,
  GSI1PK: `ZONESET#${zoneSetRevisionId}#DEMANDS`,
  GSI1SK: `${T0}#${id}`,
  demandRevisionId: id,
  networkRevisionId,
  zoneSetRevisionId,
  status: 'READY',
  createdAt: T0,
});

const zoneSetPointer = (projectId: string, id: string, networkRevisionId: string) =>
  zoneSetPointerToItem({
    schemaVersion: '1.0.0',
    projectId,
    areaId: AREA,
    zoneSetRevisionId: id,
    parentZoneSetRevisionId: null,
    networkRevisionId,
    manifestS3Key: `projects/${projectId}/areas/${AREA}/zone-sets/${id}/manifest.json`,
    manifestChecksum: `sha256:${'0'.repeat(64)}`,
    status: 'READY',
    createdBy: ADMIN_SUB,
    createdAt: T0,
  });

async function fixture(): Promise<Harness> {
  const h = harness();
  await seedProject(h, PROJECT, T0);
  await seedProject(h, OTHER_PROJECT, T0);
  await h.ports.db.put(studyAreaToItem(area));
  const net = { projectId: PROJECT, areaId: AREA, networkRevisionId: NET };
  await h.ports.blob.putImmutable(
    networkIdIndexKey(net),
    enc({
      schemaVersion: '1.0.0',
      networkRevisionId: NET,
      edgeIds: ['edge-1'],
      junctionIds: [],
      signalizedJunctionIds: [],
      transitStopIds: [],
      transitRouteIds: [],
    }),
    JSON_TYPE,
  );
  await h.ports.blob.putImmutable(
    networkRoadsKey(net),
    enc({
      type: 'FeatureCollection',
      schemaVersion: '1.0.0',
      networkRevisionId: NET,
      transitRoutes: [],
      features: [],
    }),
    JSON_TYPE,
  );
  await h.ports.db.put(zoneSetPointer(PROJECT, ZONES, NET));
  await h.ports.db.put(zoneSetPointer(PROJECT, FOREIGN_ZONES, OTHER_NET));
  // A zone set that belongs to another project only.
  await h.ports.db.put(zoneSetPointer(OTHER_PROJECT, MISSING_ZONES.replace('zzzz', 'dddd'), NET));
  await h.ports.db.put(demandPointer(PROJECT, DEMAND, NET, ZONES));
  await h.ports.db.put(demandPointer(PROJECT, DEMAND_2, NET, ZONES));
  await h.ports.db.put(demandPointer(PROJECT, FOREIGN_DEMAND, OTHER_NET, FOREIGN_ZONES));
  return h;
}

const domainItems = (h: Harness): string =>
  JSON.stringify(h.ports.db.items().filter((i) => !String(i['PK']).startsWith('IDEMP#')));

let counter = 0;
const nextIdem = () => idem(`idem-${String(++counter).padStart(16, '0')}`);
const post = (path: Record<string, string>, body: unknown, headers = nextIdem()): ApiEvent =>
  asAdmin({ path, body, headers });

const demandBody = (zoneSetRevisionId = ZONES) => ({
  zoneSetRevisionId,
  trafficInputs: [{ edgeId: 'edge-1', zoneId: 'z-out', direction: 'SOURCE' }],
  odMatrix: [
    {
      originZoneId: 'z-out',
      destinationZoneId: 'z-in',
      vehicleClass: 'passenger',
      vehiclesPerHour: 120,
    },
  ],
  seed: 7,
});

describe('POST /projects/{projectId}/demand-builds', () => {
  it('accepts inputs: stores the Demand_Request, a PENDING synthetic build, starts the job (27.5 to 27.7)', async () => {
    const h = await fixture();
    const res = await createDemandBuildRoute(post({ projectId: PROJECT }, demandBody()), h.deps);
    expect(res.statusCode).toBe(202);
    const build = json(res);
    expect(build).toMatchObject({
      status: 'PENDING',
      synthetic: true,
      dataLabel: 'SYNTHETIC_DEMAND',
      projectId: PROJECT,
      zoneSetRevisionId: ZONES,
      networkRevisionId: NET,
      createdBy: ADMIN_SUB,
    });
    const id = String(build['demandBuildId']);
    expect(id).toMatch(/^dbuild-/);
    // The stored request carries the pointer's network revision, not anything from the body (27.5).
    const key = demandBuildInputsKey({ projectId: PROJECT, demandBuildId: id });
    expect(build['inputsS3Key']).toBe(key);
    const stored = JSON.parse(
      Buffer.from((await h.ports.blob.get(key))?.bytes ?? []).toString('utf8'),
    ) as Record<string, unknown>;
    expect(stored).toMatchObject({ projectId: PROJECT, networkRevisionId: NET, seed: 7 });
    expect(h.ports.jobs.started).toHaveLength(1);
    expect(h.ports.jobs.started[0]).toMatchObject({
      machine: 'demandBuild',
      name: id,
      input: { projectId: PROJECT, inputKey: key },
    });
    // 27.14: no scenario, version or interventions object is written.
    expect(h.ports.blob.currentKeys().filter((k) => k.includes('/scenarios/'))).toEqual([]);
    expect(h.ports.db.items().filter((i) => String(i['PK']).startsWith('SCENARIO#'))).toEqual([]);
  });

  it.each(['projectId', 'networkRevisionId', 'demandRevisionId', 'status', 'synthetic'])(
    'a body with %s gives 400 VALIDATION_ERROR and writes nothing (27.3)',
    async (field) => {
      const h = await fixture();
      const value = field === 'synthetic' ? true : field === 'status' ? 'READY' : 'x-1';
      const res = await createDemandBuildRoute(
        post({ projectId: PROJECT }, { ...demandBody(), [field]: value }),
        h.deps,
      );
      expect(res.statusCode).toBe(400);
      expect(json(res)['code']).toBe('VALIDATION_ERROR');
      expect(h.ports.jobs.started).toEqual([]);
      expect(h.ports.db.items().filter((i) => String(i['SK']).startsWith('DBUILD#'))).toEqual([]);
    },
  );

  it('a foreign and an absent zone set return identical 409 bodies apart from correlationId (27.4)', async () => {
    const h = await fixture();
    const foreign = await createDemandBuildRoute(
      post({ projectId: PROJECT }, demandBody('zones-01dddd')),
      h.deps,
    );
    const absent = await createDemandBuildRoute(
      post({ projectId: PROJECT }, demandBody(MISSING_ZONES)),
      h.deps,
    );
    expect(foreign.statusCode).toBe(409);
    expect(absent.statusCode).toBe(409);
    const strip = (r: typeof foreign) => {
      return { ...json(r), correlationId: undefined } as Record<string, unknown>;
    };
    expect(strip(foreign)).toEqual(strip(absent));
    expect(strip(foreign)['code']).toBe('ZONE_SET_NOT_READY');
    expect(h.ports.blob.currentKeys().filter((k) => k.includes('/demand-builds/'))).toEqual([]);
  });

  it('a failed job start marks the build FAILED / SERVICE_UNAVAILABLE and returns 503 (27.8)', async () => {
    const h = await fixture();
    const jobs: Jobs = {
      start: () => Promise.reject(new JobStartFailed('boom')),
    };
    const deps: Deps = { ...h.deps, jobs };
    const res = await createDemandBuildRoute(post({ projectId: PROJECT }, demandBody()), deps);
    expect(res.statusCode).toBe(503);
    expect(json(res)['code']).toBe('SERVICE_UNAVAILABLE');
    const item = h.ports.db.items().find((i) => String(i['SK']).startsWith('DBUILD#'));
    expect(item).toMatchObject({
      status: 'FAILED',
      failure: { code: 'SERVICE_UNAVAILABLE', retryable: true },
    });
    const id = String(item?.['demandBuildId']);
    const got = await getDemandBuildRoute(
      asAdmin({ path: { projectId: PROJECT, demandBuildId: id } }),
      h.deps,
    );
    expect(got.statusCode).toBe(200);
    expect(json(got)).toMatchObject({ status: 'FAILED', synthetic: true });
    expect(await h.ports.db.get(demandBuildKey(PROJECT, id), { consistent: true })).not.toBeNull();
  });
});

describe('GET demand builds and revisions', () => {
  it('lists READY pointers of a zone set and reads one (27.13, 27.20)', async () => {
    const h = await fixture();
    const list = await listDemandRevisionsRoute(
      asAdmin({ path: { projectId: PROJECT }, query: { zoneSetRevisionId: ZONES } }),
      h.deps,
    );
    expect(list.statusCode).toBe(200);
    const items = (json(list)['items'] as Record<string, unknown>[]).map(
      (i) => i['demandRevisionId'],
    );
    expect(new Set(items)).toEqual(new Set([DEMAND, DEMAND_2]));
    expect(json(list)['items']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          synthetic: true,
          dataLabel: 'SYNTHETIC_DEMAND',
          networkRevisionId: NET,
        }),
      ]),
    );
    const one = await getDemandRevisionRoute(
      asAdmin({ path: { projectId: PROJECT, demandRevisionId: DEMAND } }),
      h.deps,
    );
    expect(one.statusCode).toBe(200);
    expect(json(one)).toMatchObject({ demandRevisionId: DEMAND, zoneSetRevisionId: ZONES });
  });

  it('carries origin and assumptionsVersion of a DEFAULT demand, and omits them for a legacy item', async () => {
    const h = await fixture();
    const DEFAULT_DEMAND = 'demand-01dddd';
    await h.ports.db.put({
      ...demandPointer(PROJECT, DEFAULT_DEMAND, NET, ZONES),
      origin: 'DEFAULT',
      assumptionsVersion: 'default-demand-1.0.0',
    });
    const list = await listDemandRevisionsRoute(
      asAdmin({ path: { projectId: PROJECT }, query: { zoneSetRevisionId: ZONES } }),
      h.deps,
    );
    expect(list.statusCode).toBe(200);
    const byId = new Map(
      (json(list)['items'] as Record<string, unknown>[]).map((i) => [i['demandRevisionId'], i]),
    );
    expect(byId.get(DEFAULT_DEMAND)).toMatchObject({
      origin: 'DEFAULT',
      assumptionsVersion: 'default-demand-1.0.0',
    });
    const legacyList = byId.get(DEMAND) as Record<string, unknown>;
    expect(legacyList).not.toHaveProperty('origin');
    expect(legacyList).not.toHaveProperty('assumptionsVersion');

    const get = async (id: string) =>
      json(
        await getDemandRevisionRoute(
          asAdmin({ path: { projectId: PROJECT, demandRevisionId: id } }),
          h.deps,
        ),
      );
    expect(await get(DEFAULT_DEMAND)).toMatchObject({
      origin: 'DEFAULT',
      assumptionsVersion: 'default-demand-1.0.0',
    });
    const legacy = await get(DEMAND);
    expect(legacy).not.toHaveProperty('origin');
    expect(legacy).not.toHaveProperty('assumptionsVersion');
  });

  it('an absent and a foreign demand revision give the same 404 (27.21)', async () => {
    const h = await fixture();
    await h.ports.db.put(demandPointer(OTHER_PROJECT, 'demand-01eeee', NET, ZONES));
    const get = (id: string) =>
      getDemandRevisionRoute(
        asAdmin({ path: { projectId: PROJECT, demandRevisionId: id } }),
        h.deps,
      );
    const [foreign, absent] = [await get('demand-01eeee'), await get('demand-01ffff')];
    expect(foreign.statusCode).toBe(404);
    expect(absent.statusCode).toBe(404);
    const strip = (r: typeof foreign) => {
      return { ...json(r), correlationId: undefined } as Record<string, unknown>;
    };
    expect(strip(foreign)).toEqual(strip(absent));
  });
});

describe('POST …/versions/{versionId}/demand-switch', () => {
  async function withScenario() {
    const h = await fixture();
    const { scenario } = await createScenario(
      { db: h.ports.db, blob: h.ports.blob, clock: h.ports.clock, ids: h.ports.ids },
      {
        projectId: PROJECT,
        sub: ADMIN_SUB,
        request: { name: 'S', areaId: AREA, demandRevisionId: DEMAND },
      },
    );
    return { h, scenarioId: scenario.scenarioId };
  }
  const switchCall = (
    h: Harness,
    scenarioId: string,
    body: Record<string, unknown>,
    versionId = 'v000001',
  ) => demandSwitchRoute(post({ projectId: PROJECT, scenarioId, versionId }, body), h.deps);

  it('creates a version with the parent bytes unchanged and a recorded switch (27.15)', async () => {
    const { h, scenarioId } = await withScenario();
    const res = await switchCall(h, scenarioId, {
      expectedHeadVersionId: 'v000001',
      demandRevisionId: DEMAND_2,
    });
    expect(res.statusCode).toBe(201);
    const version = json(res);
    const parentItem = h.ports.db
      .items()
      .find((i) => i['SK'] === 'VERSION#v000001' && i['PK'] === `SCENARIO#${scenarioId}`);
    expect(version).toMatchObject({
      versionId: 'v000002',
      parentVersionId: 'v000001',
      demandRevisionId: DEMAND_2,
      demandSwitch: {
        fromDemandRevisionId: DEMAND,
        toDemandRevisionId: DEMAND_2,
        selectedBy: ADMIN_SUB,
      },
    });
    expect(version['interventionsChecksum']).toBe(parentItem?.['interventionsChecksum']);
    expect(version['operationCount']).toBe(parentItem?.['operationCount']);
  });

  it('a switch to the same revision gives 400 DEMAND_REVISION_UNCHANGED at /demandRevisionId (27.16)', async () => {
    const { h, scenarioId } = await withScenario();
    const before = domainItems(h);
    const res = await switchCall(h, scenarioId, {
      expectedHeadVersionId: 'v000001',
      demandRevisionId: DEMAND,
    });
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
    expect(json(res)['fieldErrors']).toEqual([
      expect.objectContaining({ path: '/demandRevisionId', code: 'DEMAND_REVISION_UNCHANGED' }),
    ]);
    expect(domainItems(h)).toBe(before);
  });

  it('a switch to a foreign-network revision gives 400 at /demandRevisionId (27.17)', async () => {
    const { h, scenarioId } = await withScenario();
    const before = domainItems(h);
    const res = await switchCall(h, scenarioId, {
      expectedHeadVersionId: 'v000001',
      demandRevisionId: FOREIGN_DEMAND,
    });
    expect(res.statusCode).toBe(400);
    expect(json(res)['fieldErrors']).toEqual([
      expect.objectContaining({ path: '/demandRevisionId' }),
    ]);
    expect(domainItems(h)).toBe(before);
  });

  it('a stale expectedHeadVersionId gives 409 VERSION_CONFLICT and writes nothing (5.2)', async () => {
    const { h, scenarioId } = await withScenario();
    await switchCall(h, scenarioId, {
      expectedHeadVersionId: 'v000001',
      demandRevisionId: DEMAND_2,
    });
    const before = domainItems(h);
    const res = await switchCall(h, scenarioId, {
      expectedHeadVersionId: 'v000001',
      demandRevisionId: DEMAND_2,
    });
    expect(res.statusCode).toBe(409);
    expect(json(res)['code']).toBe('VERSION_CONFLICT');
    expect(domainItems(h)).toBe(before);
  });
});
