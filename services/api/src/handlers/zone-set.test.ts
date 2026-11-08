// Task 16.2: unit and handler tests for zone sets (Requirements 26.4, 26.6, 26.20,
// 26.23, 26.25, 26.26). Everything runs on the in-memory ports; nothing touches AWS.
import {
  MAX_ZONES,
  networkFeatureIndexKey,
  networkIdIndexKey,
  zoneSetGeojsonKey,
  zoneSetManifestKey,
  zoneSetTazKey,
  type StudyArea,
} from '@simtj/contracts';
import { parseTaz } from '@simtj/geospatial';
import { buildFeatureIndex } from '@simtj/geospatial/testing';
import { describe, expect, it } from 'vitest';
import {
  asAdmin,
  harness,
  idem,
  json,
  seedProject,
  type Harness,
} from '../../test/support/harness.js';
import type { ApiEvent } from '../http/pipeline.js';
import { studyAreaToItem, zoneSetPointerKey } from '../store/items.js';
import { createZoneSetRoute, getZoneSetRoute, listZoneSetsRoute } from './zone-set.js';

const PROJECT = 'prj-01aaaa';
const AREA = 'area-01aaaa';
const OTHER_AREA = 'area-01bbbb';
const NET = 'net-01aaaa';
const T0 = '2026-01-01T00:00:00.000Z';
const JSON_TYPE = 'application/json';
const enc = (value: unknown): Uint8Array => Buffer.from(JSON.stringify(value), 'utf8');

// Study area: lon -117.03 to -117.01, lat 32.52 to 32.53. Units are 1e-4 degrees from its SW corner.
const p = (x: number, y: number): [number, number] => [-117.03 + x * 1e-4, 32.52 + y * 1e-4];
const ring = (...points: [number, number][]) => [[...points, points[0] as [number, number]]];

const area = (id: string, status: StudyArea['status']): StudyArea => ({
  schemaVersion: '1.0.0',
  areaId: id,
  projectId: PROJECT,
  name: 'Zona Rio',
  boundary: {
    type: 'Polygon',
    coordinates: [[p(0, 0), p(200, 0), p(200, 100), p(0, 100), p(0, 0)]],
  },
  bboxWgs84: [-117.03, 32.52, -117.01, 32.53],
  boundaryS3Key: `projects/${PROJECT}/areas/${id}/boundary.geojson`,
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

const MANY = Array.from({ length: MAX_ZONES }, (_, i) => i);
const edgeIds = ['edge-gate', 'edge-in', ...MANY.map((i) => `edge-m${String(i)}`)];
const edgeGeometry = [
  { edgeId: 'edge-in', allowsVehicles: true, coordinates: [p(20, 20), p(30, 30)] },
  { edgeId: 'edge-gate', allowsVehicles: true, coordinates: [p(-10, 50), p(0, 50)] },
  ...MANY.map((i) => ({
    edgeId: `edge-m${String(i)}`,
    allowsVehicles: true,
    coordinates: [p(4 * i + 3, 60), p(4 * i + 4, 70)] as [number, number][],
  })),
];

const internal = {
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: ring(p(10, 10), p(50, 10), p(50, 50), p(10, 50)) },
  properties: { zoneId: 'z-in', name: 'Centro', kind: 'INTERNAL', gatewayEdgeIds: [] },
};
const surrounding = {
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: ring(p(-100, 0), p(0, 0), p(0, 100), p(-100, 100)) },
  properties: {
    zoneId: 'z-out',
    name: 'Oeste',
    kind: 'SURROUNDING',
    gatewayEdgeIds: ['edge-gate'],
  },
};
const collection = (...features: unknown[]) => ({ type: 'FeatureCollection', features });

async function fixture(status: StudyArea['status'] = 'READY'): Promise<Harness> {
  const h = harness();
  await seedProject(h, PROJECT, T0);
  await h.ports.db.put(studyAreaToItem(area(AREA, status)));
  await h.ports.db.put(studyAreaToItem(area(OTHER_AREA, 'READY')));
  const net = { projectId: PROJECT, areaId: AREA, networkRevisionId: NET };
  await h.ports.blob.putImmutable(
    networkIdIndexKey(net),
    enc({
      schemaVersion: '1.0.0',
      networkRevisionId: NET,
      edgeIds,
      junctionIds: [],
      signalizedJunctionIds: [],
      transitStopIds: [],
      transitRouteIds: [],
    }),
    JSON_TYPE,
  );
  await h.ports.blob.putImmutable(
    networkFeatureIndexKey(net),
    enc(buildFeatureIndex(NET, edgeGeometry, [], [-117.04, 32.51, -117.0, 32.54])),
    JSON_TYPE,
  );
  return h;
}

let counter = 0;
const nextIdem = () => idem(`idem-${String(++counter).padStart(16, '0')}`);
const post = (areaId: string, body: unknown, headers = nextIdem()): ApiEvent =>
  asAdmin({ path: { projectId: PROJECT, areaId }, body, headers });
const create = (h: Harness, body: unknown, areaId = AREA, headers = nextIdem()) =>
  createZoneSetRoute(post(areaId, body, headers), h.deps);

const validBody = (parent: string | null = null) => ({
  zones: collection(internal, surrounding),
  parentZoneSetRevisionId: parent,
});

const zoneKeys = (h: Harness) =>
  h.ports.blob.currentKeys().filter((k) => k.includes('/zone-sets/'));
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

describe('POST …/areas/{areaId}/zone-sets', () => {
  it('saves a zone set: three objects in order, then the READY pointer (26.18 to 26.22)', async () => {
    const h = await fixture();
    const res = await create(h, validBody());
    expect(res.statusCode).toBe(201);
    const pointer = json(res);
    const id = String(pointer['zoneSetRevisionId']);
    expect(id).toMatch(/^zones-/);
    expect(pointer).toMatchObject({
      projectId: PROJECT,
      areaId: AREA,
      networkRevisionId: NET,
      parentZoneSetRevisionId: null,
      status: 'READY',
    });
    const args = { projectId: PROJECT, areaId: AREA, zoneSetRevisionId: id };
    expect(zoneKeys(h).sort()).toEqual(
      [zoneSetGeojsonKey(args), zoneSetTazKey(args), zoneSetManifestKey(args)].sort(),
    );
    const taz = parseTaz(
      Buffer.from((await h.ports.blob.get(zoneSetTazKey(args)))?.bytes ?? []).toString('utf8'),
    );
    expect([...taz.keys()].sort()).toEqual(['z-in', 'z-out']);
    const item = await h.ports.db.get(zoneSetPointerKey(PROJECT, id), { consistent: true });
    expect(item).toMatchObject({
      GSI1PK: `AREA#${AREA}#ZONESETS`,
      ProjectItemsPK: `PROJECTITEMS#${PROJECT}`,
    });
    const manifest = JSON.parse(
      Buffer.from((await h.ports.blob.get(zoneSetManifestKey(args)))?.bytes ?? []).toString('utf8'),
    ) as Record<string, unknown>;
    expect(manifest).toMatchObject({ zoneCount: 2, gatewayToleranceMeters: 15, areaId: AREA });
  });

  it.each(['PENDING', 'PREPARING', 'VALIDATING', 'FAILED'] as const)(
    '%s area gives 409 NETWORK_NOT_READY and persists nothing (26.4)',
    async (status) => {
      const h = await fixture(status);
      const before = await snapshot(h);
      const res = await create(h, validBody());
      expect(res.statusCode).toBe(409);
      expect(json(res)['code']).toBe('NETWORK_NOT_READY');
      expect(await snapshot(h)).toBe(before);
    },
  );

  it('a parent from another area gives 400 at /parentZoneSetRevisionId (26.20)', async () => {
    const h = await fixture();
    const first = await create(h, validBody(), AREA);
    const parentId = String(json(first)['zoneSetRevisionId']);
    const before = await snapshot(h);
    // The same pointer, named under the other area, belongs to a different study area.
    const res = await create(h, validBody(parentId), OTHER_AREA);
    expect(res.statusCode).toBe(400);
    const body = json(res);
    expect(body['code']).toBe('VALIDATION_ERROR');
    expect(body['fieldErrors']).toEqual([
      expect.objectContaining({ path: '/parentZoneSetRevisionId', code: 'UNKNOWN_REFERENCE' }),
    ]);
    expect(await snapshot(h)).toBe(before);
  });

  it('a missing parent gives 400 at /parentZoneSetRevisionId (26.20)', async () => {
    const h = await fixture();
    const res = await create(h, validBody('zones-01zzzz'));
    expect(res.statusCode).toBe(400);
    expect((json(res)['fieldErrors'] as { path: string }[])[0]?.path).toBe(
      '/parentZoneSetRevisionId',
    );
    expect(zoneKeys(h)).toEqual([]);
  });

  it('returns one fieldErrors entry per validator failure and persists nothing (26.6, 26.17)', async () => {
    const h = await fixture();
    const outside = {
      ...internal,
      geometry: {
        type: 'Polygon',
        coordinates: ring(p(150, 10), p(250, 10), p(250, 50), p(150, 50)),
      },
    };
    const unknownGate = {
      ...surrounding,
      properties: { ...surrounding.properties, gatewayEdgeIds: ['edge-nope'] },
    };
    const before = await snapshot(h);
    const res = await create(h, {
      zones: collection(outside, unknownGate),
      parentZoneSetRevisionId: null,
    });
    expect(res.statusCode).toBe(400);
    const errors = json(res)['fieldErrors'] as { path: string; code: string }[];
    const pairs = errors.map((e) => `${e.path}:${e.code}`);
    expect(pairs).toContain('/zones/features/0:INTERNAL_ZONE_OUTSIDE_STUDY_AREA');
    expect(pairs).toContain('/zones/features/1:GATEWAY_EDGE_UNKNOWN');
    expect(await snapshot(h)).toBe(before);
  });

  it('an edit is a new revision with the parent set; the parent stays byte-identical (26.23)', async () => {
    const h = await fixture();
    const first = json(await create(h, validBody()));
    const parentId = String(first['zoneSetRevisionId']);
    const parentArgs = { projectId: PROJECT, areaId: AREA, zoneSetRevisionId: parentId };
    const parentKeys = [
      zoneSetGeojsonKey(parentArgs),
      zoneSetTazKey(parentArgs),
      zoneSetManifestKey(parentArgs),
    ];
    const etags = async () =>
      Promise.all(parentKeys.map(async (k) => (await h.ports.blob.head(k))?.etag));
    const parentItemBefore = JSON.stringify(
      await h.ports.db.get(zoneSetPointerKey(PROJECT, parentId), { consistent: true }),
    );
    const etagsBefore = await etags();

    const res = await create(h, { zones: collection(internal), parentZoneSetRevisionId: parentId });
    expect(res.statusCode).toBe(201);
    const second = json(res);
    expect(second['parentZoneSetRevisionId']).toBe(parentId);
    expect(second['zoneSetRevisionId']).not.toBe(parentId);
    expect(await etags()).toEqual(etagsBefore);
    expect(
      JSON.stringify(
        await h.ports.db.get(zoneSetPointerKey(PROJECT, parentId), { consistent: true }),
      ),
    ).toBe(parentItemBefore);
  });

  it('keeps the pointer item small with MAX_ZONES polygons in S3 (26.26)', async () => {
    const h = await fixture();
    const zones = MANY.map((i) => ({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: ring(p(4 * i + 2, 55), p(4 * i + 5, 55), p(4 * i + 5, 75), p(4 * i + 2, 75)),
      },
      properties: {
        zoneId: `zone-${String(i)}`,
        name: `Zone ${String(i)}`,
        kind: 'INTERNAL',
        gatewayEdgeIds: [],
      },
    }));
    const res = await create(h, { zones: collection(...zones), parentZoneSetRevisionId: null });
    expect(res.statusCode).toBe(201);
    const id = String(json(res)['zoneSetRevisionId']);
    const item = await h.ports.db.get(zoneSetPointerKey(PROJECT, id), { consistent: true });
    expect(Buffer.byteLength(JSON.stringify(item))).toBeLessThan(400 * 1024);
    expect(Buffer.byteLength(JSON.stringify(item))).toBeLessThan(2048);
    const geojson = await h.ports.blob.get(
      zoneSetGeojsonKey({ projectId: PROJECT, areaId: AREA, zoneSetRevisionId: id }),
    );
    expect(geojson?.bytes.length).toBeGreaterThan(10_000);
  });

  it('a repeated Idempotency-Key with the same body replays and creates no second revision (26.25)', async () => {
    const h = await fixture();
    const key = nextIdem();
    const first = await create(h, validBody(), AREA, key);
    const second = await create(h, validBody(), AREA, key);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.body).toBe(first.body);
    const pointers = h.ports.db.items().filter((i) => String(i['SK']).startsWith('ZONESET#'));
    expect(pointers).toHaveLength(1);
  });
});

describe('GET …/zone-sets', () => {
  it('lists newest first and reads pointer plus manifest (26.27, 26.28)', async () => {
    const h = await fixture();
    const a = json(await create(h, validBody()));
    h.ports.clock.advanceMs(1000);
    const b = json(
      await create(h, {
        zones: collection(internal),
        parentZoneSetRevisionId: String(a['zoneSetRevisionId']),
      }),
    );
    const list = await listZoneSetsRoute(
      asAdmin({ path: { projectId: PROJECT, areaId: AREA }, query: { limit: '1' } }),
      h.deps,
    );
    expect(list.statusCode).toBe(200);
    const page = json(list) as { items: Record<string, unknown>[]; nextCursor: string | null };
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).not.toBeNull();
    const all = json(
      await listZoneSetsRoute(asAdmin({ path: { projectId: PROJECT, areaId: AREA } }), h.deps),
    ) as { items: Record<string, unknown>[] };
    const ids = all.items.map((i) => i['zoneSetRevisionId']);
    expect(ids).toHaveLength(2);
    expect(new Set(ids)).toEqual(new Set([a['zoneSetRevisionId'], b['zoneSetRevisionId']]));
    expect(ids[0]).toBe(b['zoneSetRevisionId']);

    const got = await getZoneSetRoute(
      asAdmin({
        path: {
          projectId: PROJECT,
          areaId: AREA,
          zoneSetRevisionId: String(a['zoneSetRevisionId']),
        },
      }),
      h.deps,
    );
    expect(got.statusCode).toBe(200);
    const detail = json(got) as {
      pointer: Record<string, unknown>;
      manifest: Record<string, unknown>;
    };
    expect(detail.pointer['zoneSetRevisionId']).toBe(a['zoneSetRevisionId']);
    expect(detail.manifest).toMatchObject({
      zoneCount: 2,
      zoneSetRevisionId: a['zoneSetRevisionId'],
    });

    const wrongArea = await getZoneSetRoute(
      asAdmin({
        path: {
          projectId: PROJECT,
          areaId: OTHER_AREA,
          zoneSetRevisionId: String(a['zoneSetRevisionId']),
        },
      }),
      h.deps,
    );
    expect(wrongArea.statusCode).toBe(404);
  });
});
