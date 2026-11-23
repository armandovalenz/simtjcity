import { describe, expect, it, vi } from 'vitest';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  asRole,
  harness,
  json,
  seedMember,
  seedProject,
  type Harness,
} from '../../test/support/harness.js';
import { demandPointerKey } from '../domain/artifacts.js';
import {
  getDemandArtifactRoute,
  getFeatureIndexRoute,
  getTransitCatalogArtifactRoute,
  getNetworkArtifactRoute,
  getVersionArtifactRoute,
  getZoneSetArtifactRoute,
} from './artifact-access.js';

const T1 = '2026-01-01T00:00:00.000Z';
const P1 = 'prj-01aaaa';
const P2 = 'prj-01bbbb';
const AREA = 'area-01aaaa';
const NET = 'net-01aaaa';
const ZONES = 'zones-01aaaa';
const DEMAND = 'demand-01aaaa';
const SCN = 'scn-01aaaa';
const VER = 'v000001';

const netKey = (file: string, project = P1): string =>
  `projects/${project}/areas/${AREA}/revisions/${NET}/${file}`;

async function seedParents(h: Harness, project = P1): Promise<void> {
  await h.ports.db.put({
    PK: `PROJECT#${project}`,
    SK: `AREA#${AREA}`,
    projectId: project,
    areaId: AREA,
    status: 'READY',
    networkRevisionId: NET,
  });
  await h.ports.db.put({
    PK: `PROJECT#${project}`,
    SK: `ZONESET#${ZONES}`,
    projectId: project,
    areaId: AREA,
    zoneSetRevisionId: ZONES,
  });
  await h.ports.db.put({
    ...demandPointerKey(project, DEMAND),
    projectId: project,
    demandRevisionId: DEMAND,
  });
  await h.ports.db.put({
    PK: `PROJECT#${project}`,
    SK: `SCENARIO#${SCN}`,
    projectId: project,
    scenarioId: SCN,
  });
  await h.ports.db.put({
    PK: `SCENARIO#${SCN}`,
    SK: `VERSION#${VER}`,
    projectId: project,
    scenarioId: SCN,
    versionId: VER,
  });
}

async function put(h: Harness, key: string): Promise<void> {
  await h.ports.blob.putImmutable(key, new TextEncoder().encode('{}'), 'application/json');
}

async function setup(): Promise<Harness> {
  const h = harness();
  await seedProject(h, P1, T1);
  await seedParents(h);
  return h;
}

const netPath = (role?: string) => ({
  projectId: P1,
  areaId: AREA,
  networkRevisionId: NET,
  ...(role === undefined ? {} : { role }),
});

describe('artifact access: happy paths (15.1, 15.5, 15.7, 7.8)', () => {
  it('network role returns url, role and expiresAt = now + 900 s', async () => {
    const h = await setup();
    await put(h, netKey('roads.geojson'));
    const res = await getNetworkArtifactRoute(asAdmin({ path: netPath('roads') }), h.deps);
    expect(res.statusCode).toBe(200);
    const body = json(res);
    expect(body['role']).toBe('roads');
    expect(String(body['url'])).toContain(encodeURIComponent(netKey('roads.geojson')));
    expect(body['expiresAt']).toBe(new Date(h.ports.clock.now().getTime() + 900_000).toISOString());
  });

  it('the feature-index route is the network route with role featureIndex', async () => {
    const h = await setup();
    await put(h, netKey('feature-index.json'));
    const res = await getFeatureIndexRoute(asAdmin({ path: netPath() }), h.deps);
    expect(res.statusCode).toBe(200);
    expect(json(res)['role']).toBe('featureIndex');
  });

  it('the networkGeometry role presigns network-geometry.json under the revision', async () => {
    const h = await setup();
    await put(h, netKey('network-geometry.json'));
    const res = await getNetworkArtifactRoute(
      asAdmin({ path: netPath('networkGeometry') }),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
    const body = json(res);
    expect(body['role']).toBe('networkGeometry');
    expect(String(body['url'])).toContain(encodeURIComponent(netKey('network-geometry.json')));
  });
  it('demand manifest role presigns the demand manifest key', async () => {
    const h = await setup();
    const key = `projects/${P1}/demand/${DEMAND}/manifest.json`;
    await put(h, key);
    const res = await getDemandArtifactRoute(
      asAdmin({ path: { projectId: P1, demandRevisionId: DEMAND, role: 'manifest' } }),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
    expect(json(res)['role']).toBe('manifest');
    expect(String(json(res)['url'])).toContain(encodeURIComponent(key));
  });
  it('an unknown demand role is rejected', async () => {
    const h = await setup();
    const res = await getDemandArtifactRoute(
      asAdmin({ path: { projectId: P1, demandRevisionId: DEMAND, role: 'nope' } }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
  });
  it('a missing networkGeometry object (older revision) is a not-found, not a presigned URL', async () => {
    const h = await setup();
    const res = await getNetworkArtifactRoute(
      asAdmin({ path: netPath('networkGeometry') }),
      h.deps,
    );
    expect(res.statusCode).toBe(404);
  });
  it('zone set, demand and scenario version roles resolve', async () => {
    const h = await setup();
    await put(h, `projects/${P1}/areas/${AREA}/zone-sets/${ZONES}/zones.taz.xml`);
    await put(h, `projects/${P1}/demand/${DEMAND}/od-inputs.json`);
    await put(h, `projects/${P1}/scenarios/${SCN}/versions/${VER}/interventions.json`);
    const zone = await getZoneSetArtifactRoute(
      asAdmin({
        path: { projectId: P1, areaId: AREA, zoneSetRevisionId: ZONES, role: 'zonesTaz' },
      }),
      h.deps,
    );
    const demand = await getDemandArtifactRoute(
      asAdmin({ path: { projectId: P1, demandRevisionId: DEMAND, role: 'odInputs' } }),
      h.deps,
    );
    const version = await getVersionArtifactRoute(
      asAdmin({
        path: { projectId: P1, scenarioId: SCN, versionId: VER, role: 'interventions' },
      }),
      h.deps,
    );
    expect([zone.statusCode, demand.statusCode, version.statusCode]).toEqual([200, 200, 200]);
    expect(json(zone)['role']).toBe('zonesTaz');
  });
});

describe('artifact access: invalid input (15.4)', () => {
  it.each(['nope', '..', '../roads', 'roads.geojson', netKey('roads.geojson'), '__proto__'])(
    'role %s gives 400 VALIDATION_ERROR and no head call',
    async (role) => {
      const h = await setup();
      await put(h, netKey('roads.geojson'));
      const head = vi.spyOn(h.ports.blob, 'head');
      const presign = vi.spyOn(h.ports.blob, 'presignGet');
      const res = await getNetworkArtifactRoute(asAdmin({ path: netPath(role) }), h.deps);
      expect(res.statusCode).toBe(400);
      expect(json(res)['code']).toBe('VALIDATION_ERROR');
      expect(head).not.toHaveBeenCalled();
      expect(presign).not.toHaveBeenCalled();
    },
  );

  it('a role from another family is rejected (zonesTaz on a network revision)', async () => {
    const h = await setup();
    const res = await getNetworkArtifactRoute(asAdmin({ path: netPath('zonesTaz') }), h.deps);
    expect(res.statusCode).toBe(400);
  });
});

describe('artifact access: missing resources (15.2, 15.6, 15.9)', () => {
  it('a missing object gives 404 NOT_FOUND', async () => {
    const h = await setup();
    const res = await getNetworkArtifactRoute(asAdmin({ path: netPath('roads') }), h.deps);
    expect(res.statusCode).toBe(404);
    expect(json(res)['code']).toBe('NOT_FOUND');
  });

  it('a network revision that is not the READY revision of the area gives 404 and no head call', async () => {
    const h = await setup();
    await put(h, `projects/${P1}/areas/${AREA}/revisions/net-other/roads.geojson`);
    const head = vi.spyOn(h.ports.blob, 'head');
    const res = await getNetworkArtifactRoute(
      asAdmin({ path: { ...netPath('roads'), networkRevisionId: 'net-other' } }),
      h.deps,
    );
    expect(res.statusCode).toBe(404);
    expect(head).not.toHaveBeenCalled();
  });

  it('a foreign demand revision and a foreign zone set give 404 with an identical message', async () => {
    const h = await setup();
    await seedProject(h, P2, T1);
    // The objects exist under P2 and the pointers belong to P1 only.
    await put(h, `projects/${P2}/demand/${DEMAND}/od-inputs.json`);
    await put(h, `projects/${P2}/areas/${AREA}/zone-sets/${ZONES}/zones.geojson`);
    const demand = await getDemandArtifactRoute(
      asAdmin({ path: { projectId: P2, demandRevisionId: DEMAND, role: 'odInputs' } }),
      h.deps,
    );
    const zone = await getZoneSetArtifactRoute(
      asAdmin({
        path: { projectId: P2, areaId: AREA, zoneSetRevisionId: ZONES, role: 'zonesGeojson' },
      }),
      h.deps,
    );
    expect(demand.statusCode).toBe(404);
    expect(zone.statusCode).toBe(404);
    expect(json(demand)['message']).toBe(json(zone)['message']);
  });

  it('a version of another project gives 404', async () => {
    const h = await setup();
    await seedProject(h, P2, T1);
    await put(h, `projects/${P2}/scenarios/${SCN}/versions/${VER}/interventions.json`);
    const res = await getVersionArtifactRoute(
      asAdmin({
        path: { projectId: P2, scenarioId: SCN, versionId: VER, role: 'interventions' },
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(404);
  });
});

describe('artifact access: authorization (15.2, 15.3) and logging (18.5)', () => {
  it('a non-member of the project gets 404 and no presign', async () => {
    const h = await setup();
    await put(h, netKey('roads.geojson'));
    const presign = vi.spyOn(h.ports.blob, 'presignGet');
    const res = await getNetworkArtifactRoute(
      asRole('simtj-scenario-admin', USER_B_SUB, { path: netPath('roads') }),
      h.deps,
    );
    expect(res.statusCode).toBe(404);
    expect(presign).not.toHaveBeenCalled();
  });

  it('a member gets 200', async () => {
    const h = await setup();
    await seedMember(h, P1, T1, USER_A_SUB);
    await put(h, netKey('roads.geojson'));
    const res = await getNetworkArtifactRoute(
      asRole('simtj-player', USER_A_SUB, { path: netPath('roads') }),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
  });

  it('no request log line holds the presigned URL', async () => {
    const h = await setup();
    await put(h, netKey('roads.geojson'));
    const res = await getNetworkArtifactRoute(asAdmin({ path: netPath('roads') }), h.deps);
    const url = String(json(res)['url']);
    expect(JSON.stringify(h.logger)).not.toContain(url);
    expect(ADMIN_SUB).toBeTruthy();
  });
});

describe('artifact access: sidewalks role (sidewalk-geometry G-3)', () => {
  it('returns a presigned URL for the sidewalks key of the READY revision', async () => {
    const h = await setup();
    await put(h, netKey('sidewalks.geojson'));
    const res = await getNetworkArtifactRoute(asAdmin({ path: netPath('sidewalks') }), h.deps);
    expect(res.statusCode).toBe(200);
    const body = json(res);
    expect(body['role']).toBe('sidewalks');
    expect(String(body['url'])).toContain(encodeURIComponent(netKey('sidewalks.geojson')));
  });

  it('an older revision with no sidewalks object gives 404 so the reader can fall back', async () => {
    const h = await setup();
    await put(h, netKey('roads.geojson'));
    const res = await getNetworkArtifactRoute(asAdmin({ path: netPath('sidewalks') }), h.deps);
    expect(res.statusCode).toBe(404);
    expect(json(res)['code']).toBe('NOT_FOUND');
  });

  it('uses the roads authorization: a non-member gets 404 and no presign, a member gets 200', async () => {
    const h = await setup();
    await put(h, netKey('sidewalks.geojson'));
    const presign = vi.spyOn(h.ports.blob, 'presignGet');
    const denied = await getNetworkArtifactRoute(
      asRole('simtj-scenario-admin', USER_B_SUB, { path: netPath('sidewalks') }),
      h.deps,
    );
    expect(denied.statusCode).toBe(404);
    expect(presign).not.toHaveBeenCalled();
    await seedMember(h, P1, T1, USER_A_SUB);
    const allowed = await getNetworkArtifactRoute(
      asRole('simtj-player', USER_A_SUB, { path: netPath('sidewalks') }),
      h.deps,
    );
    expect(allowed.statusCode).toBe(200);
  });

  it('a raw key or a near-miss role is still rejected', async () => {
    const h = await setup();
    await put(h, netKey('sidewalks.geojson'));
    for (const role of ['sidewalks.geojson', 'Sidewalks', netKey('sidewalks.geojson')]) {
      const res = await getNetworkArtifactRoute(asAdmin({ path: netPath(role) }), h.deps);
      expect(res.statusCode).toBe(400);
    }
  });
});
describe('GET /transit/catalog/artifacts/{role} (DC-47)', () => {
  const VERSION = 'transit-catalog-ac6d0fd7286b';
  const KEY = (file: string) => `transit/catalogs/${VERSION}/display/${file}`;
  const run = async (
    h: Harness,
    role: string,
    event = asRole('simtj-player', USER_A_SUB, { path: { role } }),
  ) => getTransitCatalogArtifactRoute(event, h.deps);

  it('returns a 900 s presigned url for routes and terminals, reading no project item', async () => {
    vi.stubEnv('TRANSIT_CATALOG_VERSION', VERSION);
    try {
      const h = harness();
      await put(h, KEY('routes.geojson'));
      await put(h, KEY('terminals.geojson'));
      const routes = await run(h, 'transitRoutes');
      expect(routes.statusCode).toBe(200);
      const body = json(routes);
      expect(body['role']).toBe('transitRoutes');
      expect(String(body['url'])).toContain(encodeURIComponent(KEY('routes.geojson')));
      expect(body['expiresAt']).toBe(
        new Date(h.ports.clock.now().getTime() + 900_000).toISOString(),
      );
      const terminals = await run(h, 'transitTerminals');
      expect(terminals.statusCode).toBe(200);
      expect(String(json(terminals)['url'])).toContain(
        encodeURIComponent(KEY('terminals.geojson')),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('rejects an unknown role with VALIDATION_ERROR (400)', async () => {
    vi.stubEnv('TRANSIT_CATALOG_VERSION', VERSION);
    try {
      const res = await run(harness(), 'manifest');
      expect(res.statusCode).toBe(400);
      expect(json(res)['code']).toBe('VALIDATION_ERROR');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('answers SERVICE_UNAVAILABLE (503) without echoing the value when the version is missing or invalid', async () => {
    for (const value of [undefined, 'latest', '../x']) {
      if (value === undefined) vi.stubEnv('TRANSIT_CATALOG_VERSION', '');
      else vi.stubEnv('TRANSIT_CATALOG_VERSION', value);
      const res = await run(harness(), 'transitRoutes');
      expect(res.statusCode).toBe(503);
      expect(json(res)['code']).toBe('SERVICE_UNAVAILABLE');
      expect(res.body).not.toContain('latest');
      vi.unstubAllEnvs();
    }
  });

  it('answers NOT_FOUND (404) when the object is missing', async () => {
    vi.stubEnv('TRANSIT_CATALOG_VERSION', VERSION);
    try {
      const res = await run(harness(), 'transitRoutes');
      expect(res.statusCode).toBe(404);
      expect(json(res)['code']).toBe('NOT_FOUND');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('gives 401 without a subject and 403 for an unmapped group', async () => {
    vi.stubEnv('TRANSIT_CATALOG_VERSION', VERSION);
    try {
      const h = harness();
      await put(h, KEY('routes.geojson'));
      const anonymous = await getTransitCatalogArtifactRoute(
        {
          headers: {},
          pathParameters: { role: 'transitRoutes' },
          requestContext: { requestId: 'r', authorizer: { jwt: { claims: {} } } },
        },
        h.deps,
      );
      expect(anonymous.statusCode).toBe(401);
      const noRole = await run(
        h,
        'transitRoutes',
        asRole('not-a-role' as never, USER_A_SUB, { path: { role: 'transitRoutes' } }),
      );
      expect(noRole.statusCode).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
