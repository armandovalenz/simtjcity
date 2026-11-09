// Task 15.2: unit and handler tests for scenarios and versions (Requirements 2.11,
// 3.3, 3.4, 4.2 to 4.5, 4.7, 5.2, 5.3, 13.4, GP-8). Everything runs on the in-memory
// ports; nothing here touches AWS.
import {
  networkIdIndexKey,
  networkRoadsKey,
  networkSourceOsmKey,
  scenarioInterventionsKey,
  sha256Hex,
  type StudyArea,
} from '@simtj/contracts';
import * as scenarioEngine from '@simtj/scenario-engine';
import { beforeEach, describe, expect, it } from 'vitest';
import { FaultInjector, withFaults } from '../adapters/memory/faults.js';
import type { PatchSetIssue, PatchSetValidator } from '../domain/patch-set-validation.js';
import { STRANDED_OBJECT_TAKEOVER_MS } from '../domain/versions.js';
import type { ApiEvent, Deps } from '../http/pipeline.js';
import {
  ADMIN_SUB,
  asAdmin,
  asRole,
  harness,
  idem,
  json,
  seedProject,
  USER_A_SUB,
  type Harness,
} from '../../test/support/harness.js';
import {
  scenarioKey,
  scenarioVersionKey,
  studyAreaToItem,
  zoneSetPointerToItem,
  projectPk,
} from '../store/items.js';
import {
  createScenarioRoute,
  createVersionRoute,
  getScenarioRoute,
  getVersionRoute,
  listScenariosRoute,
  listVersionsRoute,
  makeCreateVersionRoute,
} from './version.js';

const PROJECT = 'prj-01aaaa';
const OTHER_PROJECT = 'prj-01bbbb';
const AREA = 'area-01aaaa';
const NET = 'net-01aaaa';
const OTHER_NET = 'net-01bbbb';
const DEMAND = 'demand-01aaaa';
const DEMAND_2 = 'demand-01cccc';
const FOREIGN_DEMAND = 'demand-01bbbb';
const ZONES = 'zones-01aaaa';
const FOREIGN_ZONES = 'zones-01bbbb';
const T0 = '2026-01-01T00:00:00.000Z';
const JSON_TYPE = 'application/json';

const enc = (value: unknown): Uint8Array => Buffer.from(JSON.stringify(value), 'utf8');

const area = (status: StudyArea['status']): StudyArea => ({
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
  status,
  ...(status === 'READY' ? { networkRevisionId: NET } : {}),
  ...(status === 'FAILED'
    ? {
        failure: {
          code: 'NETWORK_PARSE_FAILED',
          reasons: [{ reason: 'bad extract', ids: [], count: 0 }],
        },
      }
    : {}),
});

const networkIdIndex = (networkRevisionId: string) => ({
  schemaVersion: '1.0.0',
  networkRevisionId,
  edgeIds: ['edge-1', 'edge-2'],
  junctionIds: ['j-1', 'j-2'],
  signalizedJunctionIds: [{ junctionId: 'j-1', phaseIds: ['phase-0'] }],
  transitStopIds: ['stop-a'],
  transitRouteIds: [],
});

const roads = (networkRevisionId: string) => ({
  type: 'FeatureCollection',
  schemaVersion: '1.0.0',
  networkRevisionId,
  transitRoutes: [],
  features: [
    {
      type: 'Feature',
      id: 'edge-1',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.0, 32.52],
          [-117.01, 32.53],
        ],
      },
      properties: {
        kind: 'edge',
        fromJunctionId: 'j-1',
        toJunctionId: 'j-2',
        laneCount: 2,
        allowsVehicles: true,
        allowsBus: true,
        inStudyArea: true,
        speedMps: 13.9,
      },
    },
  ],
});

const demandPointer = (id: string, networkRevisionId: string, zoneSetRevisionId: string) => ({
  PK: projectPk(PROJECT),
  SK: `DEMAND#${id}`,
  ProjectItemsPK: `PROJECTITEMS#${PROJECT}`,
  demandRevisionId: id,
  networkRevisionId,
  zoneSetRevisionId,
  status: 'READY',
  createdAt: T0,
});

const zoneSetPointer = (id: string, networkRevisionId: string) =>
  zoneSetPointerToItem({
    schemaVersion: '1.0.0',
    projectId: PROJECT,
    areaId: AREA,
    zoneSetRevisionId: id,
    parentZoneSetRevisionId: null,
    networkRevisionId,
    manifestS3Key: `projects/${PROJECT}/areas/${AREA}/zone-sets/${id}/manifest.json`,
    manifestChecksum: `sha256:${'0'.repeat(64)}`,
    status: 'READY',
    createdBy: ADMIN_SUB,
    createdAt: T0,
  });

const patchSet = (baseNetworkRevisionId = NET, edgeIds: readonly string[] = ['edge-1']) => ({
  schemaVersion: '1.0.0',
  baseNetworkRevisionId,
  operations: edgeIds.map((edgeId, i) => ({
    opId: `op-${String(i + 1)}`,
    type: 'REVERSE_DIRECTION',
    edgeId,
  })),
});

let counter = 0;
const nextIdem = () => idem(`idem-${String(++counter).padStart(16, '0')}`);

const noIssues: PatchSetValidator = () => [];

interface Fixture {
  readonly h: Harness;
  readonly deps: Deps;
  readonly faults: FaultInjector;
}

async function fixture(status: StudyArea['status'] = 'READY'): Promise<Fixture> {
  const h = harness();
  const faults = new FaultInjector();
  const deps: Deps = {
    ...h.deps,
    db: withFaults('db', h.ports.db, faults),
    blob: withFaults('blob', h.ports.blob, faults),
  };
  await seedProject(h, PROJECT, T0);
  await seedProject(h, OTHER_PROJECT, T0);
  await h.ports.db.put(studyAreaToItem(area(status)));
  const net = { projectId: PROJECT, areaId: AREA, networkRevisionId: NET };
  await h.ports.blob.putImmutable(
    networkSourceOsmKey(net),
    Buffer.from('<osm/>'),
    'application/xml',
  );
  await h.ports.blob.putImmutable(networkIdIndexKey(net), enc(networkIdIndex(NET)), JSON_TYPE);
  await h.ports.blob.putImmutable(networkRoadsKey(net), enc(roads(NET)), JSON_TYPE);
  await h.ports.db.put(demandPointer(DEMAND, NET, ZONES));
  await h.ports.db.put(zoneSetPointer(ZONES, NET));
  await h.ports.db.put(demandPointer(DEMAND_2, NET, ZONES));
  // A demand revision built for another network revision (4.5).
  await h.ports.db.put(demandPointer(FOREIGN_DEMAND, OTHER_NET, FOREIGN_ZONES));
  await h.ports.db.put(zoneSetPointer(FOREIGN_ZONES, OTHER_NET));
  return { h, deps, faults };
}

const post = (path: Record<string, string>, body: unknown, headers = nextIdem()): ApiEvent =>
  asAdmin({ path, body, headers });

async function newScenario(f: Fixture): Promise<string> {
  const res = await createScenarioRoute(
    post({ projectId: PROJECT }, { name: 'S1', areaId: AREA, demandRevisionId: DEMAND }),
    f.deps,
  );
  expect(res.statusCode).toBe(201);
  return String((json(res)['scenario'] as Record<string, unknown>)['scenarioId']);
}

async function saveVersion(
  f: Fixture,
  scenarioId: string,
  body: {
    parentVersionId: string;
    expectedHeadVersionId: string;
    demandRevisionId?: string;
    patchSet?: unknown;
  },
  validator: PatchSetValidator = noIssues,
  headers = nextIdem(),
) {
  const routeFn = makeCreateVersionRoute(validator);
  return routeFn(
    post(
      { projectId: PROJECT, scenarioId },
      { demandRevisionId: DEMAND, patchSet: patchSet(), ...body },
      headers,
    ),
    f.deps,
  );
}

/** Items (without idempotency records) and every current object, for before/after checks. */
async function snapshot(h: Harness): Promise<string> {
  const items = h.ports.db
    .items()
    .filter((i) => !String(i['PK']).startsWith('IDEMP#'))
    .map((i) => JSON.stringify(i))
    .sort();
  const objects: string[] = [];
  for (const key of h.ports.blob.currentKeys()) {
    const head = await h.ports.blob.head(key);
    objects.push(`${key}=${String(head?.etag)}`);
  }
  return JSON.stringify({ items, objects });
}

const interventionKeys = (h: Harness) =>
  h.ports.blob.currentKeys().filter((k) => k.endsWith('/interventions.json'));

describe('POST /projects/{projectId}/scenarios (2.11, 3.3, 3.4, 11.1 to 11.3)', () => {
  it.each(['PENDING', 'PREPARING', 'VALIDATING', 'FAILED'] as const)(
    '%s study area gives 409 NETWORK_NOT_READY naming the status and persists nothing (2.11)',
    async (status) => {
      const f = await fixture(status);
      const before = await snapshot(f.h);
      const res = await createScenarioRoute(
        post({ projectId: PROJECT }, { name: 'S1', areaId: AREA, demandRevisionId: DEMAND }),
        f.deps,
      );
      expect(res.statusCode).toBe(409);
      const body = json(res);
      expect(body['code']).toBe('NETWORK_NOT_READY');
      expect(String(body['message'])).toContain(status);
      expect(await snapshot(f.h)).toBe(before);
    },
  );

  it('creates the scenario and an empty v000001 in one go (11.1 to 11.3)', async () => {
    const f = await fixture();
    const res = await createScenarioRoute(
      post({ projectId: PROJECT }, { name: 'Baseline', areaId: AREA, demandRevisionId: DEMAND }),
      f.deps,
    );
    expect(res.statusCode).toBe(201);
    const { scenario, version } = json(res) as {
      scenario: Record<string, unknown>;
      version: Record<string, unknown>;
    };
    expect(String(scenario['scenarioId'])).toMatch(/^scn-/);
    expect(scenario).toMatchObject({
      networkRevisionId: NET,
      headVersionId: 'v000001',
      createdBy: ADMIN_SUB,
      areaId: AREA,
    });
    expect(version).toMatchObject({
      versionId: 'v000001',
      parentVersionId: null,
      operationCount: 0,
      networkRevisionId: NET,
      demandRevisionId: DEMAND,
      createdBy: { kind: 'USER', userId: ADMIN_SUB },
      status: 'READY',
    });
    const key = scenarioInterventionsKey({
      projectId: PROJECT,
      scenarioId: String(scenario['scenarioId']),
      scenarioVersionId: 'v000001',
    });
    expect(version['interventionsS3Key']).toBe(key);
    const stored = await f.h.ports.blob.get(key);
    const doc = JSON.parse(Buffer.from(stored?.bytes ?? []).toString('utf8')) as Record<
      string,
      unknown
    >;
    expect(doc).toMatchObject({ baseNetworkRevisionId: NET, operations: [] });
    expect(version['interventionsChecksum']).toBe(
      `sha256:${sha256Hex(stored?.bytes ?? new Uint8Array())}`,
    );
    const item = await f.h.ports.db.get(scenarioKey(PROJECT, String(scenario['scenarioId'])), {
      consistent: true,
    });
    expect(item?.['ProjectItemsPK']).toBe(`PROJECTITEMS#${PROJECT}`);
  });

  it('two scenarios in one area share one source.osm.xml and write no network artifact (3.3, 3.4)', async () => {
    const f = await fixture();
    const networkKeys = (h: Harness) =>
      h.ports.blob.currentKeys().filter((k) => !k.includes('/scenarios/'));
    const before = networkKeys(f.h);
    await newScenario(f);
    await newScenario(f);
    expect(networkKeys(f.h)).toEqual(before);
    expect(f.h.ports.blob.currentKeys().filter((k) => k.endsWith('/source.osm.xml'))).toHaveLength(
      1,
    );
    expect(interventionKeys(f.h)).toHaveLength(2);
  });

  it('rejects a demand revision of a foreign network with a fieldError at /demandRevisionId (4.5)', async () => {
    const f = await fixture();
    const before = await snapshot(f.h);
    const res = await createScenarioRoute(
      post({ projectId: PROJECT }, { name: 'S', areaId: AREA, demandRevisionId: FOREIGN_DEMAND }),
      f.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(json(res)['fieldErrors'])).toContain('/demandRevisionId');
    expect(await snapshot(f.h)).toBe(before);
  });
});

describe('POST …/versions (4.1 to 4.8, 5.1 to 5.3)', () => {
  let f: Fixture;
  let scn: string;
  beforeEach(async () => {
    f = await fixture();
    scn = await newScenario(f);
  });

  it('saves v000002 with a USER createdBy, checksum and operation count (4.6, 4.8)', async () => {
    const res = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
    });
    expect(res.statusCode).toBe(201);
    const version = json(res);
    expect(version).toMatchObject({
      versionId: 'v000002',
      parentVersionId: 'v000001',
      operationCount: 1,
      createdBy: { kind: 'USER', userId: ADMIN_SUB },
    });
    const stored = await f.h.ports.blob.get(String(version['interventionsS3Key']));
    expect(version['interventionsChecksum']).toBe(
      `sha256:${sha256Hex(stored?.bytes ?? new Uint8Array())}`,
    );
    const scenario = await f.h.ports.db.get(scenarioKey(PROJECT, scn), { consistent: true });
    expect(scenario?.['headVersionId']).toBe('v000002');
  });

  it('409 NETWORK_REVISION_MISMATCH when the patch set targets another network revision (4.3)', async () => {
    const before = await snapshot(f.h);
    const res = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
      patchSet: patchSet(OTHER_NET),
    });
    expect(res.statusCode).toBe(409);
    expect(json(res)['code']).toBe('NETWORK_REVISION_MISMATCH');
    expect(await snapshot(f.h)).toBe(before);
  });

  it('400 with a fieldError at /parentVersionId when the parent does not exist (4.2)', async () => {
    const before = await snapshot(f.h);
    const res = await saveVersion(f, scn, {
      parentVersionId: 'v000009',
      expectedHeadVersionId: 'v000001',
    });
    expect(res.statusCode).toBe(400);
    const body = json(res);
    expect(body['code']).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(body['fieldErrors'])).toContain('/parentVersionId');
    expect(await snapshot(f.h)).toBe(before);
  });

  it('a validatePatchSet ERROR returns the issue at its operation and persists nothing (4.4)', async () => {
    const before = await snapshot(f.h);
    const issue: PatchSetIssue = {
      code: 'INVALID_OPERATION_TARGET',
      severity: 'ERROR',
      message: 'Operation targets a road segment that cannot be reversed.',
      opId: 'op-1',
      affectedIds: ['edge-1'],
    };
    const res = await saveVersion(
      f,
      scn,
      { parentVersionId: 'v000001', expectedHeadVersionId: 'v000001' },
      () => [issue],
    );
    expect(res.statusCode).toBe(400);
    const body = json(res);
    expect(body['code']).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(body['fieldErrors'])).toContain('/patchSet/operations/0');
    expect(await snapshot(f.h)).toBe(before);
  });

  it('a WARNING alone does not block the save', async () => {
    const warning: PatchSetIssue = {
      code: 'TRIPS_MAY_REROUTE',
      severity: 'WARNING',
      message: 'Trips may reroute.',
      opId: 'op-1',
      affectedIds: ['edge-1'],
    };
    const res = await saveVersion(
      f,
      scn,
      { parentVersionId: 'v000001', expectedHeadVersionId: 'v000001' },
      () => [warning],
    );
    expect(res.statusCode).toBe(201);
  });

  it('an operation on an unknown road segment is UNKNOWN_REFERENCE and persists nothing (4.4)', async () => {
    const before = await snapshot(f.h);
    const res = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
      patchSet: patchSet(NET, ['edge-404']),
    });
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('UNKNOWN_REFERENCE');
    expect(await snapshot(f.h)).toBe(before);
  });

  it('a demand revision of a foreign network is a fieldError at /demandRevisionId (4.5)', async () => {
    const before = await snapshot(f.h);
    const res = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
      demandRevisionId: FOREIGN_DEMAND,
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(json(res)['fieldErrors'])).toContain('/demandRevisionId');
    expect(await snapshot(f.h)).toBe(before);
  });

  it('a valid demand revision different from the parent needs the demand switch (27.18)', async () => {
    const res = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
      demandRevisionId: DEMAND_2,
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(json(res)['fieldErrors'])).toContain('DEMAND_SWITCH_REQUIRED');
  });

  it('V2 and V3 both with parent v000001 store v000002 and v000003 and leave v000001 untouched (4.7)', async () => {
    const v1Key = scenarioVersionKey(scn, 'v000001');
    const v1Item = JSON.stringify(await f.h.ports.db.get(v1Key, { consistent: true }));
    const v1Object = scenarioInterventionsKey({
      projectId: PROJECT,
      scenarioId: scn,
      scenarioVersionId: 'v000001',
    });
    const v1Etag = (await f.h.ports.blob.head(v1Object))?.etag;

    const v2 = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
    });
    const v3 = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000002',
      patchSet: patchSet(NET, ['edge-2']),
    });
    expect(json(v2)).toMatchObject({ versionId: 'v000002', parentVersionId: 'v000001' });
    expect(json(v3)).toMatchObject({ versionId: 'v000003', parentVersionId: 'v000001' });
    expect(JSON.stringify(await f.h.ports.db.get(v1Key, { consistent: true }))).toBe(v1Item);
    expect((await f.h.ports.blob.head(v1Object))?.etag).toBe(v1Etag);
  });

  it('a stale head returns VERSION_CONFLICT naming the current head and changes nothing (5.2, 5.3)', async () => {
    const first = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
    });
    expect(first.statusCode).toBe(201);
    const before = await snapshot(f.h);
    const stale = await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
      patchSet: patchSet(NET, ['edge-2']),
    });
    expect(stale.statusCode).toBe(409);
    const body = json(stale);
    expect(body['code']).toBe('VERSION_CONFLICT');
    expect(body['retryable']).toBe(false);
    expect(String(body['message'])).toContain('v000002');
    expect(await snapshot(f.h)).toBe(before);
  });

  it('a transaction fault after the S3 write leaves the object and no item; a retry converges (13.4, 12.6)', async () => {
    const key = nextIdem();
    // newScenario already used one transaction; fail the next one.
    f.faults.failNth('db.transact', f.faults.count('db.transact') + 1);
    const failed = await saveVersion(
      f,
      scn,
      { parentVersionId: 'v000001', expectedHeadVersionId: 'v000001' },
      noIssues,
      key,
    );
    expect(failed.statusCode).toBeGreaterThanOrEqual(500);
    const v2Object = scenarioInterventionsKey({
      projectId: PROJECT,
      scenarioId: scn,
      scenarioVersionId: 'v000002',
    });
    expect(await f.h.ports.blob.head(v2Object)).not.toBeNull();
    expect(
      await f.h.ports.db.get(scenarioVersionKey(scn, 'v000002'), { consistent: true }),
    ).toBeNull();
    const scenario = await f.h.ports.db.get(scenarioKey(PROJECT, scn), { consistent: true });
    expect(scenario?.['headVersionId']).toBe('v000001');

    // Same Idempotency-Key: the reserved version ID and equal bytes count as already written.
    const retried = await saveVersion(
      f,
      scn,
      { parentVersionId: 'v000001', expectedHeadVersionId: 'v000001' },
      noIssues,
      key,
    );
    expect(retried.statusCode).toBe(201);
    expect(json(retried)['versionId']).toBe('v000002');
  });

  describe('GP-8 takeover of a stranded interventions.json', () => {
    const strand = async (): Promise<string> => {
      const key = scenarioInterventionsKey({
        projectId: PROJECT,
        scenarioId: scn,
        scenarioVersionId: 'v000002',
      });
      await f.h.ports.blob.putImmutable(key, Buffer.from('{"stranded":true}'), JSON_TYPE);
      return key;
    };

    it('takes over an unreferenced object older than 120 s', async () => {
      const key = await strand();
      f.h.ports.clock.advanceMs(STRANDED_OBJECT_TAKEOVER_MS + 1000);
      const res = await saveVersion(f, scn, {
        parentVersionId: 'v000001',
        expectedHeadVersionId: 'v000001',
      });
      expect(res.statusCode).toBe(201);
      const stored = await f.h.ports.blob.get(key);
      expect(Buffer.from(stored?.bytes ?? []).toString('utf8')).toContain('REVERSE_DIRECTION');
    });

    it('refuses an unreferenced object younger than 120 s with VERSION_CONFLICT', async () => {
      const key = await strand();
      f.h.ports.clock.advanceMs(10_000);
      const before = await snapshot(f.h);
      const res = await saveVersion(f, scn, {
        parentVersionId: 'v000001',
        expectedHeadVersionId: 'v000001',
      });
      expect(res.statusCode).toBe(409);
      expect(json(res)['code']).toBe('VERSION_CONFLICT');
      expect(String(json(res)['message'])).toContain('v000001');
      expect(await snapshot(f.h)).toBe(before);
      const stored = await f.h.ports.blob.get(key);
      expect(Buffer.from(stored?.bytes ?? []).toString('utf8')).toBe('{"stranded":true}');
    });
  });

  it('without the engine exports the production validator fails closed and persists nothing', async () => {
    const engine = scenarioEngine as unknown as Record<string, unknown>;
    if (typeof engine['validatePatchSet'] === 'function') return; // engine landed: covered by its own tests
    const before = await snapshot(f.h);
    const res = await createVersionRoute(
      post(
        { projectId: PROJECT, scenarioId: scn },
        {
          parentVersionId: 'v000001',
          expectedHeadVersionId: 'v000001',
          demandRevisionId: DEMAND,
          patchSet: patchSet(),
        },
      ),
      f.deps,
    );
    expect(res.statusCode).toBe(500);
    expect(await snapshot(f.h)).toBe(before);
  });

  it('a Player cannot save a version (scenarioVersion.save) and nothing is written', async () => {
    const before = await snapshot(f.h);
    const res = await makeCreateVersionRoute(noIssues)(
      asRole('simtj-player', USER_A_SUB, {
        path: { projectId: PROJECT, scenarioId: scn },
        headers: nextIdem(),
        body: {
          parentVersionId: 'v000001',
          expectedHeadVersionId: 'v000001',
          demandRevisionId: DEMAND,
          patchSet: patchSet(),
        },
      }),
      f.deps,
    );
    expect([403, 404]).toContain(res.statusCode);
    expect(await snapshot(f.h)).toBe(before);
  });
});

describe('scenario and version reads (11.4, 17.3, 17.4, 6.9)', () => {
  it('lists scenarios, gets one, lists versions ascending with paging, gets one version', async () => {
    const f = await fixture();
    const scn = await newScenario(f);
    await newScenario(f);
    await saveVersion(f, scn, { parentVersionId: 'v000001', expectedHeadVersionId: 'v000001' });
    await saveVersion(f, scn, {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000002',
      patchSet: patchSet(NET, ['edge-2']),
    });

    const scenarios = json(
      await listScenariosRoute(asAdmin({ path: { projectId: PROJECT } }), f.deps),
    );
    expect((scenarios['items'] as unknown[]).length).toBe(2);

    const one = await getScenarioRoute(
      asAdmin({ path: { projectId: PROJECT, scenarioId: scn } }),
      f.deps,
    );
    expect(json(one)).toMatchObject({ scenarioId: scn, headVersionId: 'v000003' });

    const page1 = json(
      await listVersionsRoute(
        asAdmin({ path: { projectId: PROJECT, scenarioId: scn }, query: { limit: '2' } }),
        f.deps,
      ),
    );
    const items1 = page1['items'] as Record<string, unknown>[];
    expect(items1.map((v) => v['versionId'])).toEqual(['v000001', 'v000002']);
    expect(typeof page1['nextCursor']).toBe('string');
    const page2 = json(
      await listVersionsRoute(
        asAdmin({
          path: { projectId: PROJECT, scenarioId: scn },
          query: { limit: '2', cursor: String(page1['nextCursor']) },
        }),
        f.deps,
      ),
    );
    expect((page2['items'] as Record<string, unknown>[]).map((v) => v['versionId'])).toEqual([
      'v000003',
    ]);
    expect(page2['nextCursor']).toBeNull();

    const v3 = await getVersionRoute(
      asAdmin({ path: { projectId: PROJECT, scenarioId: scn, versionId: 'v000003' } }),
      f.deps,
    );
    expect(json(v3)).toMatchObject({ versionId: 'v000003', parentVersionId: 'v000001' });
  });

  it('a scenario placed under another project is NOT_FOUND, like a missing one (6.9)', async () => {
    const f = await fixture();
    const scn = await newScenario(f);
    for (const route of [getScenarioRoute, listVersionsRoute]) {
      const res = await route(
        asAdmin({ path: { projectId: OTHER_PROJECT, scenarioId: scn } }),
        f.deps,
      );
      expect(res.statusCode).toBe(404);
    }
    const missing = await getVersionRoute(
      asAdmin({ path: { projectId: PROJECT, scenarioId: scn, versionId: 'v000009' } }),
      f.deps,
    );
    expect(missing.statusCode).toBe(404);
  });
});
