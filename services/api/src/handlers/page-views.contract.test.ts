// 2d-editor G-03 / DC-36 response views, served on the in-memory ports from the committed Zona Río
// fixture: ScenarioPage, StudyAreaPage, ZoneSetPage, ZoneSetWithManifest, DemandRevisionPage and
// CreateScenarioResponse. Every body is parsed with the named contract schema (not a copy of it),
// and the auth rules are the routes' own: `project.view` for the reads, `scenarioVersion.save`
// for the create, and a non-member sees the same not-found as a missing project.
import { readFileSync } from 'node:fs';
import {
  CreateScenarioResponseSchema,
  DemandRevisionPageSchema,
  ScenarioPageSchema,
  StudyAreaPageSchema,
  ZoneSetPageSchema,
  ZoneSetWithManifestSchema,
  networkIdIndexKey,
  networkRoadsKey,
  sha256Hex,
  zoneSetManifestKey,
  type StudyArea,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  asRole,
  harness,
  idem,
  json,
  seedMember,
  seedProject,
  type Harness,
} from '../../test/support/harness.js';
import type { ApiEvent } from '../http/pipeline.js';
import { projectPk, studyAreaToItem, zoneSetPointerToItem } from '../store/items.js';
import { listAreasRoute } from './area.js';
import { getDemandRevisionRoute, listDemandRevisionsRoute } from './demand-input.js';
import { createScenarioRoute, listScenariosRoute } from './version.js';
import { getZoneSetRoute, listZoneSetsRoute } from './zone-set.js';

const FX = new URL('../../../../fixtures/zona-rio/', import.meta.url);
const PROJECT = 'prj-fixture-zona-rio';
const AREA = 'area-fixture-zona-rio';
const NET = 'net-fixture-zona-rio-v1';
const ZONES = 'zones-fixture-zona-rio-v1';
const DEMAND = 'demand-fixture-zona-rio-v1';
const T0 = '2026-11-08T00:00:00.000Z';
const readBytes = (path: string): Buffer => readFileSync(new URL(path, FX));
const zonesManifest = readBytes('zones/manifest.json');

async function seed(): Promise<Harness> {
  const h = harness();
  await seedProject(h, PROJECT, T0);
  await seedMember(h, PROJECT, T0, USER_A_SUB);
  const net = { projectId: PROJECT, areaId: AREA, networkRevisionId: NET };
  const area: StudyArea = {
    schemaVersion: '1.0.0',
    areaId: AREA,
    projectId: PROJECT,
    name: 'Zona Rio reference',
    boundary: JSON.parse(readBytes('boundary.geojson').toString('utf8')) as StudyArea['boundary'],
    bboxWgs84: [-117.025, 32.52, -117.01, 32.53],
    boundaryS3Key: `projects/${PROJECT}/areas/${AREA}/revisions/${NET}/boundary.geojson`,
    status: 'READY',
    networkRevisionId: NET,
  };
  await h.ports.db.put(studyAreaToItem(area));
  await h.ports.blob.putImmutable(
    networkIdIndexKey(net),
    readBytes('reference/network-id-index.json'),
    'application/json',
  );
  await h.ports.blob.putImmutable(
    networkRoadsKey(net),
    readBytes('reference/roads.geojson'),
    'application/geo+json',
  );
  const manifestKey = zoneSetManifestKey({
    projectId: PROJECT,
    areaId: AREA,
    zoneSetRevisionId: ZONES,
  });
  await h.ports.blob.putImmutable(manifestKey, zonesManifest, 'application/json');
  await h.ports.db.put(
    zoneSetPointerToItem({
      schemaVersion: '1.0.0',
      projectId: PROJECT,
      areaId: AREA,
      zoneSetRevisionId: ZONES,
      parentZoneSetRevisionId: null,
      networkRevisionId: NET,
      manifestS3Key: manifestKey,
      manifestChecksum: `sha256:${sha256Hex(zonesManifest)}`,
      status: 'READY',
      createdBy: ADMIN_SUB,
      createdAt: T0,
    }),
  );
  // A READY Demand_Pointer; synthetic demand (no demand build runs here, no observed data).
  await h.ports.db.put({
    PK: projectPk(PROJECT),
    SK: `DEMAND#${DEMAND}`,
    ProjectItemsPK: `PROJECTITEMS#${PROJECT}`,
    GSI1PK: `ZONESET#${ZONES}#DEMANDS`,
    GSI1SK: `${T0}#${DEMAND}`,
    demandRevisionId: DEMAND,
    networkRevisionId: NET,
    zoneSetRevisionId: ZONES,
    status: 'READY',
    createdAt: T0,
  });
  return h;
}

const read = (path: Record<string, string>, query?: Record<string, string>) => ({
  path,
  ...(query === undefined ? {} : { query }),
});
const readers: readonly {
  name: string;
  run: (h: Harness, ev: ApiEvent) => Promise<{ statusCode: number; body?: string }>;
  event: (project: string) => Parameters<typeof asAdmin>[0];
}[] = [
  {
    name: 'GET …/areas',
    run: (h, ev) => listAreasRoute(ev, h.deps),
    event: (p) => read({ projectId: p }),
  },
  {
    name: 'GET …/scenarios',
    run: (h, ev) => listScenariosRoute(ev, h.deps),
    event: (p) => read({ projectId: p }),
  },
  {
    name: 'GET …/zone-sets',
    run: (h, ev) => listZoneSetsRoute(ev, h.deps),
    event: (p) => read({ projectId: p, areaId: AREA }),
  },
  {
    name: 'GET …/zone-sets/{id}',
    run: (h, ev) => getZoneSetRoute(ev, h.deps),
    event: (p) => read({ projectId: p, areaId: AREA, zoneSetRevisionId: ZONES }),
  },
  {
    name: 'GET …/demand-revisions',
    run: (h, ev) => listDemandRevisionsRoute(ev, h.deps),
    event: (p) => read({ projectId: p }, { zoneSetRevisionId: ZONES }),
  },
  {
    name: 'GET …/demand-revisions/{id}',
    run: (h, ev) => getDemandRevisionRoute(ev, h.deps),
    event: (p) => read({ projectId: p, demandRevisionId: DEMAND }),
  },
];

describe('G-03 / DC-36 views over the Zona Río fixture', () => {
  it('POST …/scenarios answers a CreateScenarioResponse whose head is the empty v000001', async () => {
    const h = await seed();
    const res = await createScenarioRoute(
      asAdmin({
        path: { projectId: PROJECT },
        body: { name: 'Zona Rio A', areaId: AREA, demandRevisionId: DEMAND },
        headers: idem('idem-g03-create-0001'),
      }),
      h.deps,
    );
    expect(res.statusCode, res.body ?? '').toBe(201);
    const body = CreateScenarioResponseSchema.parse(json(res));
    expect(body.version.versionId).toBe('v000001');
    expect(body.scenario.headVersionId).toBe(body.version.versionId);
    expect(body.version.operationCount).toBe(0);
    expect(body.version.parentVersionId).toBeNull();
  });

  it('every list and get answers its named contract view', async () => {
    const h = await seed();
    const created = json(
      await createScenarioRoute(
        asAdmin({
          path: { projectId: PROJECT },
          body: { name: 'Zona Rio A', areaId: AREA, demandRevisionId: DEMAND },
          headers: idem('idem-g03-create-0002'),
        }),
        h.deps,
      ),
    );
    const scenarioId = (created['scenario'] as { scenarioId: string }).scenarioId;
    const call = async (name: string) => {
      const reader = readers.find((r) => r.name === name);
      if (reader === undefined) throw new Error(name);
      const res = await reader.run(h, asAdmin(reader.event(PROJECT)));
      expect(res.statusCode, name).toBe(200);
      return JSON.parse(res.body ?? 'null') as unknown;
    };
    const areas = StudyAreaPageSchema.parse(await call('GET …/areas'));
    expect(areas.items.map((a) => a.areaId)).toEqual([AREA]);
    expect(areas.nextCursor).toBeNull();
    const scenarios = ScenarioPageSchema.parse(await call('GET …/scenarios'));
    expect(scenarios.items.map((s) => s.scenarioId)).toEqual([scenarioId]);
    const zoneSets = ZoneSetPageSchema.parse(await call('GET …/zone-sets'));
    expect(zoneSets.items.map((z) => z.zoneSetRevisionId)).toEqual([ZONES]);
    const detail = ZoneSetWithManifestSchema.parse(await call('GET …/zone-sets/{id}'));
    expect(detail.pointer.zoneSetRevisionId).toBe(detail.manifest.zoneSetRevisionId);
    const demand = DemandRevisionPageSchema.parse(await call('GET …/demand-revisions'));
    expect(demand.items.map((d) => d.demandRevisionId)).toEqual([DEMAND]);
    // Demand is synthetic and says so on every item.
    expect(demand.items.map((d) => [d.synthetic, d.dataLabel])).toEqual([
      [true, 'SYNTHETIC_DEMAND'],
    ]);
    const one = await call('GET …/demand-revisions/{id}');
    expect(one).toMatchObject({ demandRevisionId: DEMAND, synthetic: true });
  });

  it('a page honours limit and nextCursor (ScenarioPage)', async () => {
    const h = await seed();
    for (const n of [1, 2, 3]) {
      const res = await createScenarioRoute(
        asAdmin({
          path: { projectId: PROJECT },
          body: { name: `S${String(n)}`, areaId: AREA, demandRevisionId: DEMAND },
          headers: idem(`idem-g03-page-000${String(n)}`),
        }),
        h.deps,
      );
      expect(res.statusCode).toBe(201);
      h.ports.clock.advanceMs(1000);
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 5; guard += 1) {
      const res = await listScenariosRoute(
        asAdmin(read({ projectId: PROJECT }, { limit: '2', ...(cursor ? { cursor } : {}) })),
        h.deps,
      );
      const page = ScenarioPageSchema.parse(json(res));
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((s) => s.scenarioId));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    expect(new Set(seen).size).toBe(3);
    expect(seen).toHaveLength(3);
  });

  it.each(readers)(
    '$name: a member of any role reads it; a non-member gets the missing-project 404',
    async (reader) => {
      const h = await seed();
      const asPlayer = await reader.run(
        h,
        asRole('simtj-player', USER_A_SUB, reader.event(PROJECT)),
      );
      expect(asPlayer.statusCode).toBe(200);
      const outsider = await reader.run(
        h,
        asRole('simtj-scenario-admin', USER_B_SUB, reader.event(PROJECT)),
      );
      const missing = await reader.run(
        h,
        asRole('simtj-scenario-admin', USER_B_SUB, reader.event('prj-does-not-exist')),
      );
      expect(outsider.statusCode).toBe(404);
      expect(missing.statusCode).toBe(404);
      const strip = (body?: string): unknown => ({
        ...(JSON.parse(body ?? '{}') as Record<string, unknown>),
        correlationId: undefined,
      });
      expect(strip(outsider.body)).toEqual(strip(missing.body));
    },
  );

  it('a Player cannot create a scenario and nothing is written', async () => {
    const h = await seed();
    const before = h.ports.db.items().length;
    const res = await createScenarioRoute(
      asRole('simtj-player', USER_A_SUB, {
        path: { projectId: PROJECT },
        body: { name: 'No', areaId: AREA, demandRevisionId: DEMAND },
        headers: idem('idem-g03-denied-0001'),
      }),
      h.deps,
    );
    expect([403, 404]).toContain(res.statusCode);
    expect(h.ports.db.items().length).toBe(before);
  });

  it('the demand revision list requires its zoneSetRevisionId filter (27.13)', async () => {
    const h = await seed();
    const res = await listDemandRevisionsRoute(asAdmin(read({ projectId: PROJECT })), h.deps);
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(json(res)['fieldErrors'])).toContain('/zoneSetRevisionId');
  });

  it('a malformed limit is a 400 VALIDATION_ERROR, not a partial page', async () => {
    const h = await seed();
    const res = await listScenariosRoute(
      asAdmin(read({ projectId: PROJECT }, { limit: '0' })),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
  });
});
