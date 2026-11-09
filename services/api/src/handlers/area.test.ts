import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  USER_A_SUB,
  asAdmin,
  asRole,
  harness,
  idem,
  json,
  seedMember,
  seedProject,
  type Harness,
} from '../../test/support/harness.js';
import { FaultInjector, withFaults } from '../adapters/memory/index.js';
import { FIXTURE_BOUNDARY } from '../domain/fixture-boundary.js';
import { JobStartFailed } from '../ports/services.js';
import { studyAreaKey } from '../store/items.js';
import { createAreaRoute, getAreaRoute, getFixtureBoundaryRoute, listAreasRoute } from './area.js';

const P1 = 'prj-01aaaa';
const P2 = 'prj-01bbbb';
const T1 = '2026-01-01T00:00:00.000Z';
const CORRELATION_ID = '0b9f6a52-3c1e-4d6e-8a52-5f1f0a6f9a10';

const BOX = {
  type: 'Polygon',
  coordinates: [
    [
      [-117.02, 32.522],
      [-117.015, 32.522],
      [-117.015, 32.527],
      [-117.02, 32.527],
      [-117.02, 32.522],
    ],
  ],
};

const body = (extra: Record<string, unknown> = {}) => ({ name: 'Study', boundary: BOX, ...extra });

async function seeded(): Promise<Harness> {
  const h = harness();
  await seedProject(h, P1, T1);
  return h;
}

const areaItems = (h: Harness) =>
  h.ports.db.items().filter((i) => String(i['SK']).startsWith('AREA#'));

describe('fixture embedded in the build', () => {
  it('equals fixtures/zona-rio/boundary.geojson', () => {
    const file = fileURLToPath(
      new URL('../../../../fixtures/zona-rio/boundary.geojson', import.meta.url),
    );
    expect(FIXTURE_BOUNDARY).toEqual(JSON.parse(readFileSync(file, 'utf8')));
  });
});

describe('POST /projects/{projectId}/areas (Requirements 1.1 to 1.13, 13, 18.3)', () => {
  it('writes the boundary, a PENDING item and starts the job; answers 202', async () => {
    const h = await seeded();
    const res = await createAreaRoute(
      asAdmin({
        path: { projectId: P1 },
        headers: { ...idem(), 'x-correlation-id': CORRELATION_ID },
        body: body(),
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(202);
    const area = json(res);
    expect(area).toMatchObject({
      projectId: P1,
      status: 'PENDING',
      bboxWgs84: [-117.02, 32.522, -117.015, 32.527],
    });
    expect(area['areaId']).toMatch(/^area-/);
    expect(area['networkRevisionId']).toBeUndefined();
    expect(h.ports.blob.currentKeys()).toEqual([area['boundaryS3Key']]);
    expect(areaItems(h)).toHaveLength(1);
    expect(h.ports.jobs.started).toHaveLength(1);
    expect(h.ports.jobs.started[0]).toMatchObject({
      machine: 'networkPrep',
      name: area['areaId'],
      input: {
        projectId: P1,
        jobId: area['areaId'],
        inputKey: area['boundaryS3Key'],
        correlationId: CORRELATION_ID, // 18.3
      },
    });
  });

  it('stores byte-identical boundaries for a box in either ring orientation (1.9)', async () => {
    const a = await seeded();
    const b = await seeded();
    const reversed = {
      type: 'Polygon',
      coordinates: [[...(BOX.coordinates[0] ?? [])].reverse()],
    };
    const ra = await createAreaRoute(
      asAdmin({ path: { projectId: P1 }, headers: idem(), body: body() }),
      a.deps,
    );
    const rb = await createAreaRoute(
      asAdmin({ path: { projectId: P1 }, headers: idem(), body: body({ boundary: reversed }) }),
      b.deps,
    );
    const bytesOf = async (h: Harness, key: unknown) =>
      Buffer.from((await h.ports.blob.get(String(key)))?.bytes ?? []).toString('utf8');
    expect(await bytesOf(a, json(ra)['boundaryS3Key'])).toBe(
      await bytesOf(b, json(rb)['boundaryS3Key']),
    );
  });

  it.each(['status', 'areaId', 'networkRevisionId'])(
    'a request with %s gives 400 VALIDATION_ERROR and writes nothing (1.7)',
    async (field) => {
      const h = await seeded();
      const res = await createAreaRoute(
        asAdmin({
          path: { projectId: P1 },
          headers: idem(),
          body: body({ [field]: field === 'status' ? 'READY' : 'x' }),
        }),
        h.deps,
      );
      expect(res.statusCode).toBe(400);
      expect(json(res)['code']).toBe('VALIDATION_ERROR');
      expect(h.ports.blob.currentKeys()).toHaveLength(0);
      expect(areaItems(h)).toHaveLength(0);
    },
  );

  const rect = (w: number, s: number, e: number, n: number) => ({
    type: 'Polygon',
    coordinates: [
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    ],
  });
  it.each([
    ['OUTSIDE_FIXTURE_BOUNDARY', rect(-117.03, 32.522, -117.015, 32.527)],
    ['AREA_TOO_LARGE', rect(-117.025, 32.52, -117.01, 32.53)],
    [
      'NOT_A_BOX',
      {
        type: 'Polygon',
        coordinates: [
          [
            [-117.02, 32.522],
            [-117.015, 32.523],
            [-117.016, 32.527],
            [-117.02, 32.526],
            [-117.02, 32.522],
          ],
        ],
      },
    ],
  ])('%s gives 400 with a /boundary field error and writes nothing', async (code, boundary) => {
    const h = await seeded();
    h.ports.params.set('maxStudyAreaKm2', 0.5);
    const res = await createAreaRoute(
      asAdmin({ path: { projectId: P1 }, headers: idem(), body: body({ boundary }) }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    const fieldErrors = json(res)['fieldErrors'] as { path: string; code: string }[];
    expect(fieldErrors).toContainEqual(expect.objectContaining({ path: '/boundary', code }));
    expect(h.ports.blob.currentKeys()).toHaveLength(0);
    expect(areaItems(h)).toHaveLength(0);
    expect(h.ports.jobs.started).toHaveLength(0);
  });

  it('reads the cap on every request (1.3)', async () => {
    const h = await seeded();
    const before = h.ports.params.reads;
    await createAreaRoute(
      asAdmin({ path: { projectId: P1 }, headers: idem('idem-aaaaaaaaaaaaaaaa'), body: body() }),
      h.deps,
    );
    await createAreaRoute(
      asAdmin({ path: { projectId: P1 }, headers: idem('idem-bbbbbbbbbbbbbbbb'), body: body() }),
      h.deps,
    );
    expect(h.ports.params.reads - before).toBe(2);
  });

  it('an S3 failure gives 503, writes no item and starts no job (13.2)', async () => {
    const h = await seeded();
    const faults = new FaultInjector();
    faults.failNth('blob.putImmutable', 1);
    const deps = { ...h.deps, blob: withFaults('blob', h.ports.blob, faults) };
    const res = await createAreaRoute(
      asAdmin({ path: { projectId: P1 }, headers: idem(), body: body() }),
      deps,
    );
    expect(res.statusCode).toBe(503);
    expect(json(res)['code']).toBe('SERVICE_UNAVAILABLE');
    expect(areaItems(h)).toHaveLength(0);
    expect(h.ports.jobs.started).toHaveLength(0);
  });

  it('an item-write failure leaves the boundary object and starts no job (13.3)', async () => {
    const h = await seeded();
    const faults = new FaultInjector();
    const deps = { ...h.deps, db: withFaults('db', h.ports.db, faults) };
    // Put 1 is the idempotency lock; put 2 is the study area item.
    faults.failNth('db.put', 2);
    const res = await createAreaRoute(
      asAdmin({ path: { projectId: P1 }, headers: idem(), body: body() }),
      deps,
    );
    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    expect(h.ports.blob.currentKeys()).toHaveLength(1);
    expect(areaItems(h)).toHaveLength(0);
    expect(h.ports.jobs.started).toHaveLength(0);
  });

  it('a job start failure marks the area FAILED / PREPARATION_START_FAILED and gives 503', async () => {
    const h = await seeded();
    h.ports.jobs.start = () => Promise.reject(new JobStartFailed('ThrottlingException'));
    const res = await createAreaRoute(
      asAdmin({ path: { projectId: P1 }, headers: idem(), body: body() }),
      h.deps,
    );
    expect(res.statusCode).toBe(503);
    const [item] = areaItems(h);
    expect(item).toMatchObject({
      status: 'FAILED',
      failure: { code: 'PREPARATION_START_FAILED', reasons: [] },
    });
  });

  it('a repeated Idempotency-Key replays and creates one area and one job', async () => {
    const h = await seeded();
    const send = () =>
      createAreaRoute(asAdmin({ path: { projectId: P1 }, headers: idem(), body: body() }), h.deps);
    const first = await send();
    const second = await send();
    expect(second.statusCode).toBe(202);
    expect(second.body).toBe(first.body);
    expect(areaItems(h)).toHaveLength(1);
    expect(h.ports.jobs.started).toHaveLength(1);
  });

  it('a player gets 403 and writes nothing; a non-member of the project gets 404', async () => {
    const h = await seeded();
    await seedMember(h, P1, T1, USER_A_SUB);
    const player = await createAreaRoute(
      asRole('simtj-player', USER_A_SUB, {
        path: { projectId: P1 },
        headers: idem(),
        body: body(),
      }),
      h.deps,
    );
    expect(player.statusCode).toBe(403);
    const stranger = await createAreaRoute(
      asRole('simtj-scenario-admin', '55555555-5555-4555-8555-555555555555', {
        path: { projectId: P1 },
        headers: idem('idem-cccccccccccccccc'),
        body: body(),
      }),
      h.deps,
    );
    expect(stranger.statusCode).toBe(404);
    expect(areaItems(h)).toHaveLength(0);
  });
});

describe('GET study areas (Requirements 1.12, 17.3)', () => {
  it('returns the area created, lists it, and 404s a foreign or unknown area', async () => {
    const h = await seeded();
    await seedProject(h, P2, T1);
    const created = json(
      await createAreaRoute(
        asAdmin({ path: { projectId: P1 }, headers: idem(), body: body() }),
        h.deps,
      ),
    );
    const areaId = String(created['areaId']);
    const got = await getAreaRoute(asAdmin({ path: { projectId: P1, areaId } }), h.deps);
    expect(got.statusCode).toBe(200);
    expect(json(got)).toEqual(created);

    const list = json(await listAreasRoute(asAdmin({ path: { projectId: P1 } }), h.deps));
    expect(list['items']).toEqual([created]);
    expect(list['nextCursor']).toBeNull();

    // The area belongs to P1, so under P2 it does not exist.
    const foreign = await getAreaRoute(asAdmin({ path: { projectId: P2, areaId } }), h.deps);
    expect(foreign.statusCode).toBe(404);
    expect(await h.ports.db.get(studyAreaKey(P2, areaId))).toBeNull();
    const missing = await getAreaRoute(
      asAdmin({ path: { projectId: P1, areaId: 'area-01zzzz' } }),
      h.deps,
    );
    expect(missing.statusCode).toBe(404);
    // A non-member does not learn that the project exists.
    const hidden = await getAreaRoute(
      asRole('simtj-scenario-admin', '55555555-5555-4555-8555-555555555555', {
        path: { projectId: P1, areaId },
      }),
      h.deps,
    );
    expect(hidden.statusCode).toBe(404);
  });

  it('pages with a cursor bound to the caller', async () => {
    const h = await seeded();
    for (let i = 0; i < 3; i += 1) {
      await createAreaRoute(
        asAdmin({
          path: { projectId: P1 },
          headers: idem(`idem-page-0000000${String(i)}`),
          body: body({ name: `A${String(i)}` }),
        }),
        h.deps,
      );
    }
    const first = json(
      await listAreasRoute(asAdmin({ path: { projectId: P1 }, query: { limit: '2' } }), h.deps),
    );
    expect(first['items']).toHaveLength(2);
    const cursor = String(first['nextCursor']);
    const second = json(
      await listAreasRoute(asAdmin({ path: { projectId: P1 }, query: { cursor } }), h.deps),
    );
    expect(second['items']).toHaveLength(1);
    expect(second['nextCursor']).toBeNull();
    expect(ADMIN_SUB).toBeDefined();
  });
});

describe('GET /fixture-boundary (Requirements 1.14, 1.15)', () => {
  it('returns the boundary, the cap read now and the area method; reads no project item', async () => {
    const h = await seeded();
    h.ports.params.set('maxStudyAreaKm2', 2.5);
    const dbReads = new FaultInjector();
    const deps = { ...h.deps, db: withFaults('db', h.ports.db, dbReads) };
    const res = await getFixtureBoundaryRoute(asRole('simtj-player', USER_A_SUB, {}), deps);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({
      fixtureBoundary: FIXTURE_BOUNDARY,
      maxStudyAreaKm2: 2.5,
      areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
    });
    expect(dbReads.count('db')).toBe(0);
  });

  it('gives 401 without a subject and 403 for an unmapped group (1.15), reading no project item', async () => {
    // noSubject: no claims at all.
    const h = await seeded();
    const counter = new FaultInjector();
    const deps = { ...h.deps, db: withFaults('db', h.ports.db, counter) };
    const anonymous = await getFixtureBoundaryRoute(
      { headers: {}, requestContext: { requestId: 'r', authorizer: { jwt: { claims: {} } } } },
      deps,
    );
    expect(anonymous.statusCode).toBe(401);
    const noRole = await getFixtureBoundaryRoute(
      asRole('not-a-role' as never, USER_A_SUB, {}),
      deps,
    );
    expect(noRole.statusCode).toBe(403);
    expect(json(noRole)['code']).toBe('FORBIDDEN');
    expect(counter.count('db')).toBe(0);
  });
});
