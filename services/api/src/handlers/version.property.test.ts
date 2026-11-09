// Task 15.3. Property 4: Version numbers are gapless, parents are earlier, and
// stale writers lose. Validates: Requirements 4.9, 4.6, 4.7, 5.4, 3.3.
// Model-based: random save sequences (random existing parent, fresh or stale
// expected head) run against the in-memory ports and a trivial model.
import {
  networkIdIndexKey,
  networkRoadsKey,
  compareVersionIds,
  type StudyArea,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createScenario, createVersion, listScenarioVersionsPage } from '../domain/versions.js';
import { harness } from '../../test/support/harness.js';
import { projectPk, studyAreaToItem, zoneSetPointerToItem } from '../store/items.js';

const PROJECT = 'prj-01aaaa';
const AREA = 'area-01aaaa';
const NET = 'net-01aaaa';
const DEMAND = 'demand-01aaaa';
const ZONES = 'zones-01aaaa';
const SUB = '11111111-1111-4111-8111-111111111111';
const T0 = '2026-01-01T00:00:00.000Z';
const enc = (v: unknown): Uint8Array => Buffer.from(JSON.stringify(v), 'utf8');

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

async function setup() {
  const h = harness();
  const net = { projectId: PROJECT, areaId: AREA, networkRevisionId: NET };
  await h.ports.db.put(studyAreaToItem(area));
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
    'application/json',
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
    'application/json',
  );
  await h.ports.db.put({
    PK: projectPk(PROJECT),
    SK: `DEMAND#${DEMAND}`,
    demandRevisionId: DEMAND,
    networkRevisionId: NET,
    zoneSetRevisionId: ZONES,
    status: 'READY',
  });
  await h.ports.db.put(
    zoneSetPointerToItem({
      schemaVersion: '1.0.0',
      projectId: PROJECT,
      areaId: AREA,
      zoneSetRevisionId: ZONES,
      parentZoneSetRevisionId: null,
      networkRevisionId: NET,
      manifestS3Key: `projects/${PROJECT}/areas/${AREA}/zone-sets/${ZONES}/manifest.json`,
      manifestChecksum: `sha256:${'0'.repeat(64)}`,
      status: 'READY',
      createdBy: SUB,
      createdAt: T0,
    }),
  );
  return h;
}

const step = fc.record({ parent: fc.nat(50), stale: fc.boolean() });

describe('Property 4: version numbers are gapless, parents are earlier, stale writers lose', () => {
  it('Property 4 (Validates: Requirements 4.9, 4.6, 4.7, 5.4, 3.3)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 8 }), async (steps) => {
        const h = await setup();
        const deps = { db: h.ports.db, blob: h.ports.blob, clock: h.ports.clock, ids: h.ports.ids };
        const { scenario } = await createScenario(deps, {
          projectId: PROJECT,
          sub: SUB,
          request: { name: 'S', areaId: AREA, demandRevisionId: DEMAND },
        });
        const model: { id: string; parent: string | null }[] = [{ id: 'v000001', parent: null }];
        for (const s of steps) {
          const head = model[model.length - 1]?.id ?? 'v000001';
          const parent = model[s.parent % model.length]?.id ?? 'v000001';
          const expected = s.stale && model.length > 1 ? (model[0]?.id ?? head) : head;
          const itemsBefore = JSON.stringify(h.ports.db.items());
          const keysBefore = h.ports.blob.currentKeys().length;
          const call = createVersion(deps, {
            projectId: PROJECT,
            scenarioId: scenario.scenarioId,
            sub: SUB,
            validator: () => [],
            request: {
              parentVersionId: parent,
              expectedHeadVersionId: expected,
              demandRevisionId: DEMAND,
              patchSet: {
                schemaVersion: '1.0.0',
                baseNetworkRevisionId: NET,
                operations: [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: 'edge-1' }],
              },
            },
          });
          if (expected !== head) {
            // A stale writer loses and changes no item and no object (5.4).
            await expect(call).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
            expect(JSON.stringify(h.ports.db.items())).toBe(itemsBefore);
            expect(h.ports.blob.currentKeys().length).toBe(keysBefore);
            continue;
          }
          const saved = await call;
          // Gapless successor of the head, whichever version is the parent (4.6, 4.7).
          expect(saved.versionId).toBe(`v${String(model.length + 1).padStart(6, '0')}`);
          expect(saved.parentVersionId).toBe(parent);
          model.push({ id: saved.versionId, parent });
        }
        const listed = await listScenarioVersionsPage(deps.db, {
          sub: SUB,
          projectId: PROJECT,
          scenarioId: scenario.scenarioId,
          limit: 100,
        });
        expect(listed.items.map((v) => v.versionId)).toEqual(model.map((m) => m.id));
        for (const v of listed.items) {
          if (v.parentVersionId !== null) {
            expect(compareVersionIds(v.parentVersionId, v.versionId)).toBeLessThan(0);
            expect(model.some((m) => m.id === v.parentVersionId)).toBe(true);
          }
        }
        // 3.3: only interventions objects were added beside the network artifacts.
        expect(
          h.ports.blob.currentKeys().filter((k) => k.endsWith('/interventions.json')),
        ).toHaveLength(model.length);
      }),
    );
  });
});
