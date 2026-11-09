// Tasks 17.4 and 17.5. Model-based properties over random sequences of scenario
// creations, version saves and demand switches on the in-memory ports.
//
// Property 23: Demand changes happen only through recorded demand switches.
//   Validates: Requirements 27.19, 27.15, 27.18
// Property 24: Every scenario version's demand revision names a ready zone set on the same network.
//   Validates: Requirements 27.23, 3.2
import {
  networkIdIndexKey,
  networkRoadsKey,
  type PatchSet,
  type StudyArea,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { harness, type Harness } from '../../test/support/harness.js';
import { projectPk, studyAreaToItem, zoneSetPointerToItem } from '../store/items.js';
import { DomainError } from '../http/errors.js';
import { createScenario, createVersion, demandSwitch, type VersionDeps } from './versions.js';

const PROJECT = 'prj-01aaaa';
const AREA = 'area-01aaaa';
const NET = 'net-01aaaa';
const OTHER_NET = 'net-01bbbb';
const SUB = '11111111-1111-4111-8111-111111111111';
const T0 = '2026-01-01T00:00:00.000Z';
const ZONES_OK = 'zones-01aaaa';
const ZONES_FOREIGN = 'zones-01bbbb';
const ZONES_GONE = 'zones-01cccc';
const enc = (v: unknown): Uint8Array => Buffer.from(JSON.stringify(v), 'utf8');

/** READY and valid, READY and valid, foreign network, zone set missing, pointer missing. */
const POOL = [
  'demand-01aaaa',
  'demand-01abab',
  'demand-01bbbb',
  'demand-01cccc',
  'demand-01dddd',
] as const;
const VALID = new Set<string>([POOL[0], POOL[1]]);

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

const zoneSet = (id: string, networkRevisionId: string) =>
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
    createdBy: SUB,
    createdAt: T0,
  });

const demandItem = (id: string, networkRevisionId: string, zoneSetRevisionId: string) => ({
  PK: projectPk(PROJECT),
  SK: `DEMAND#${id}`,
  demandRevisionId: id,
  networkRevisionId,
  zoneSetRevisionId,
  status: 'READY',
  createdAt: T0,
});

async function setup(): Promise<{ h: Harness; deps: VersionDeps }> {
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
  await h.ports.db.put(zoneSet(ZONES_OK, NET));
  await h.ports.db.put(zoneSet(ZONES_FOREIGN, OTHER_NET));
  await h.ports.db.put(demandItem(POOL[0], NET, ZONES_OK));
  await h.ports.db.put(demandItem(POOL[1], NET, ZONES_OK));
  await h.ports.db.put(demandItem(POOL[2], OTHER_NET, ZONES_FOREIGN));
  await h.ports.db.put(demandItem(POOL[3], NET, ZONES_GONE));
  return {
    h,
    deps: { db: h.ports.db, blob: h.ports.blob, clock: h.ports.clock, ids: h.ports.ids },
  };
}

type Action =
  | { kind: 'create'; demand: number }
  | { kind: 'save'; scenario: number; parent: number; demand: number }
  | { kind: 'switch'; scenario: number; parent: number; demand: number };

const demandIndex = fc.nat(POOL.length - 1);
const action: fc.Arbitrary<Action> = fc.oneof(
  fc.record({ kind: fc.constant('create' as const), demand: demandIndex }),
  fc.record({
    kind: fc.constant('save' as const),
    scenario: fc.nat(5),
    parent: fc.nat(50),
    demand: demandIndex,
  }),
  fc.record({
    kind: fc.constant('switch' as const),
    scenario: fc.nat(5),
    parent: fc.nat(50),
    demand: demandIndex,
  }),
);
const sequence = fc.array(action, { minLength: 1, maxLength: 14 });

const patchSet: PatchSet = {
  schemaVersion: '1.0.0',
  baseNetworkRevisionId: NET,
  operations: [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: 'edge-1' }],
};

const state = (h: Harness): string =>
  JSON.stringify([
    h.ports.db.items().filter((i) => !String(i['PK']).startsWith('IDEMP#')),
    h.ports.blob.currentKeys(),
  ]);

interface ModelVersion {
  readonly id: string;
  readonly demand: string;
}
interface ModelScenario {
  readonly scenarioId: string;
  readonly versions: ModelVersion[];
}

const fieldCodes = (error: unknown): string[] =>
  error instanceof DomainError ? error.fieldErrors.map((f) => `${f.path}:${f.code}`) : [];

/** Runs a sequence and checks the per-step rules; returns the final scenarios. */
async function run(steps: Action[], h: Harness, deps: VersionDeps): Promise<ModelScenario[]> {
  const scenarios: ModelScenario[] = [];
  for (const step of steps) {
    const before = state(h);
    if (step.kind === 'create') {
      const demand = POOL[step.demand] as string;
      try {
        const { scenario } = await createScenario(deps, {
          projectId: PROJECT,
          sub: SUB,
          request: { name: 'S', areaId: AREA, demandRevisionId: demand },
        });
        expect(VALID.has(demand)).toBe(true);
        scenarios.push({ scenarioId: scenario.scenarioId, versions: [{ id: 'v000001', demand }] });
      } catch (error) {
        expect(VALID.has(demand)).toBe(false);
        expect(fieldCodes(error)).toEqual(['/demandRevisionId:UNKNOWN_REFERENCE']);
        expect(state(h)).toBe(before);
      }
      continue;
    }
    const model = scenarios.length === 0 ? undefined : scenarios[step.scenario % scenarios.length];
    if (model === undefined) continue;
    const parent = model.versions[step.parent % model.versions.length] as ModelVersion;
    const head = model.versions[model.versions.length - 1] as ModelVersion;
    const demand = POOL[step.demand] as string;
    try {
      const saved =
        step.kind === 'save'
          ? await createVersion(deps, {
              projectId: PROJECT,
              scenarioId: model.scenarioId,
              sub: SUB,
              validator: () => [],
              request: {
                parentVersionId: parent.id,
                expectedHeadVersionId: head.id,
                demandRevisionId: demand,
                patchSet,
              },
            })
          : await demandSwitch(deps, {
              projectId: PROJECT,
              scenarioId: model.scenarioId,
              versionId: parent.id,
              sub: SUB,
              request: { expectedHeadVersionId: head.id, demandRevisionId: demand },
            });
      // Accepted: a save keeps the parent's demand; a switch changes it to a valid one.
      if (step.kind === 'save') expect(demand).toBe(parent.demand);
      else {
        expect(demand).not.toBe(parent.demand);
        expect(VALID.has(demand)).toBe(true);
      }
      model.versions.push({ id: saved.versionId, demand });
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect(state(h)).toBe(before); // a rejected request commits nothing
      const codes = fieldCodes(error);
      if (step.kind === 'save' && demand !== parent.demand && VALID.has(demand)) {
        expect(codes).toEqual(['/demandRevisionId:DEMAND_SWITCH_REQUIRED']);
      } else if (step.kind === 'switch' && demand === parent.demand) {
        expect(codes).toEqual(['/demandRevisionId:DEMAND_REVISION_UNCHANGED']);
      } else {
        expect(codes).toEqual(['/demandRevisionId:UNKNOWN_REFERENCE']);
      }
    }
  }
  return scenarios;
}

describe('Property 23: demand changes happen only through recorded demand switches', () => {
  it('Property 23 (Validates: Requirements 27.19, 27.15, 27.18)', async () => {
    await fc.assert(
      fc.asyncProperty(sequence, async (steps) => {
        const { h, deps } = await setup();
        const scenarios = await run(steps, h, deps);
        for (const model of scenarios) {
          const items = h.ports.db
            .items()
            .filter((i) => i['PK'] === `SCENARIO#${model.scenarioId}`)
            .sort((a, b) => String(a['SK']).localeCompare(String(b['SK'])));
          expect(items).toHaveLength(model.versions.length);
          const byId = new Map(items.map((i) => [String(i['versionId']), i]));
          for (const version of items) {
            const parentId = version['parentVersionId'];
            if (parentId === null) {
              expect(version['demandSwitch']).toBeUndefined();
              continue;
            }
            const parent = byId.get(parentId as string);
            expect(parent).toBeDefined();
            const recorded = version['demandSwitch'] as Record<string, unknown> | undefined;
            if (recorded === undefined) {
              expect(version['demandRevisionId']).toBe(parent?.['demandRevisionId']);
            } else {
              expect(recorded['fromDemandRevisionId']).toBe(parent?.['demandRevisionId']);
              expect(recorded['toDemandRevisionId']).toBe(version['demandRevisionId']);
              expect(version['demandRevisionId']).not.toBe(parent?.['demandRevisionId']);
              expect(version['interventionsChecksum']).toBe(parent?.['interventionsChecksum']);
            }
          }
        }
      }),
    );
  });
});

describe('Property 24: every scenario version names a ready zone set on the same network', () => {
  it('Property 24 (Validates: Requirements 27.23, 3.2)', async () => {
    await fc.assert(
      fc.asyncProperty(sequence, async (steps) => {
        const { h, deps } = await setup();
        const scenarios = await run(steps, h, deps);
        for (const model of scenarios) {
          const scenario = h.ports.db
            .items()
            .find(
              (i) => i['SK'] === `SCENARIO#${model.scenarioId}` && i['PK'] === projectPk(PROJECT),
            );
          const versions = h.ports.db
            .items()
            .filter((i) => i['PK'] === `SCENARIO#${model.scenarioId}`);
          expect(versions.length).toBeGreaterThan(0);
          for (const version of versions) {
            const demand = await h.ports.db.get(
              { PK: projectPk(PROJECT), SK: `DEMAND#${String(version['demandRevisionId'])}` },
              { consistent: true },
            );
            expect(demand).not.toBeNull();
            const zones = await h.ports.db.get(
              { PK: projectPk(PROJECT), SK: `ZONESET#${String(demand?.['zoneSetRevisionId'])}` },
              { consistent: true },
            );
            expect(zones).not.toBeNull();
            expect(zones?.['status']).toBe('READY');
            expect(zones?.['networkRevisionId']).toBe(version['networkRevisionId']);
            expect(version['networkRevisionId']).toBe(scenario?.['networkRevisionId']);
          }
        }
      }),
    );
  });
});
