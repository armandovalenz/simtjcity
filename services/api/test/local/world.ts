// Shared setup for the emulator flows: real DynamoDB/S3 adapters over the local
// stack, in-memory fakes for the services that have no emulator here (Cognito,
// Step Functions, Lambda invoke, SSM). Environment-dependent; see compose.yaml.
import {
  networkBoundaryKey,
  networkConversionSettingsKey,
  networkFeatureIndexKey,
  networkIdIndexKey,
  networkIdMappingKey,
  networkManifestKey,
  networkNetXmlKey,
  networkRoadsKey,
  networkSourceOsmKey,
  type StudyArea,
} from '@simtj/contracts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { FakeCognito } from '../../src/adapters/memory/cognito.js';
import { UlidIds, seededPrng } from '../../src/adapters/memory/ids.js';
import { FakeInvoker } from '../../src/adapters/memory/invoker.js';
import { FakeJobs } from '../../src/adapters/memory/jobs.js';
import { FakeParams } from '../../src/adapters/memory/params.js';
import type { Deps } from '../../src/http/pipeline.js';
import { createCapturingLogger } from '../../src/log/logger.js';
import { projectToItem, studyAreaToItem, zoneSetPointerToItem } from '../../src/store/items.js';
import { ADMIN_SUB } from '../support/harness.js';
import type { LocalStack } from './tables.js';

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const FIXTURE_DIR = `${REPO_ROOT}fixtures/zona-rio`;
export const REFERENCE_DIR = `${FIXTURE_DIR}/reference`;
export const FIXTURE_NET = 'net-fixture-zona-rio-v1';
export const T0 = '2026-01-01T00:00:00.000Z';

export interface World {
  readonly stack: LocalStack;
  readonly deps: Deps;
  readonly cognito: FakeCognito;
  readonly jobs: FakeJobs;
  readonly invoker: FakeInvoker;
}

/** Real AWS adapters for Db and Blob; fakes for the rest. One shared `TestClock`. */
export function createWorld(stack: LocalStack, overrides: Partial<Deps> = {}): World {
  const cognito = new FakeCognito();
  const jobs = new FakeJobs();
  const invoker = new FakeInvoker();
  const deps: Deps = {
    db: stack.db,
    blob: stack.blob,
    jobs,
    invoker,
    params: new FakeParams(),
    cognito,
    clock: stack.clock,
    ids: new UlidIds(stack.clock, seededPrng(7)),
    logger: createCapturingLogger(),
    ...overrides,
  };
  return { stack, deps, cognito, jobs, invoker };
}

const read = (path: string): Buffer => readFileSync(path);

export interface SeededNetwork {
  readonly projectId: string;
  readonly areaId: string;
  readonly networkRevisionId: string;
  /** Every network object key written, by role. */
  readonly keys: Readonly<Record<string, string>>;
  readonly edgeIds: readonly string[];
}

/**
 * Writes the committed reference network (fixtures/zona-rio/reference) under a
 * project and area of the test, then puts a `READY` study area item. The reference
 * build is not re-run here; task 25.4 runs the real Network_Preparer instead.
 */
export async function seedReadyArea(
  world: World,
  ids: { projectId: string; areaId: string },
): Promise<SeededNetwork> {
  const net = { ...ids, networkRevisionId: FIXTURE_NET };
  const files: [string, string, Uint8Array, string][] = [
    [
      'boundary',
      networkBoundaryKey(net),
      read(`${FIXTURE_DIR}/boundary.geojson`),
      'application/geo+json',
    ],
    [
      'sourceOsm',
      networkSourceOsmKey(net),
      gunzipSync(read(`${FIXTURE_DIR}/source.osm.xml.gz`)),
      'application/xml',
    ],
    ['roads', networkRoadsKey(net), read(`${REFERENCE_DIR}/roads.geojson`), 'application/geo+json'],
    [
      'network',
      networkNetXmlKey(net),
      gunzipSync(read(`${REFERENCE_DIR}/network.net.xml.gz`)),
      'application/xml',
    ],
    [
      'manifest',
      networkManifestKey(net),
      read(`${REFERENCE_DIR}/manifest.json`),
      'application/json',
    ],
    [
      'conversionSettings',
      networkConversionSettingsKey(net),
      read(`${REFERENCE_DIR}/conversion-settings.json`),
      'application/json',
    ],
    [
      'idMapping',
      networkIdMappingKey(net),
      read(`${REFERENCE_DIR}/id-mapping.json`),
      'application/json',
    ],
    [
      'networkIdIndex',
      networkIdIndexKey(net),
      read(`${REFERENCE_DIR}/network-id-index.json`),
      'application/json',
    ],
    [
      'featureIndex',
      networkFeatureIndexKey(net),
      read(`${REFERENCE_DIR}/feature-index.json`),
      'application/json',
    ],
  ];
  const keys: Record<string, string> = {};
  for (const [role, key, bytes, contentType] of files) {
    await world.deps.blob.putImmutable(key, bytes, contentType);
    keys[role] = key;
  }
  const boundary = JSON.parse(
    read(`${FIXTURE_DIR}/boundary.geojson`).toString('utf8'),
  ) as StudyArea['boundary'];
  const area: StudyArea = {
    schemaVersion: '1.0.0',
    areaId: ids.areaId,
    projectId: ids.projectId,
    name: 'Zona Rio reference',
    boundary,
    bboxWgs84: [-117.025, 32.52, -117.01, 32.53],
    boundaryS3Key: keys['boundary'] ?? '',
    status: 'READY',
    networkRevisionId: FIXTURE_NET,
  };
  await world.deps.db.put(studyAreaToItem(area));
  const index = JSON.parse(read(`${REFERENCE_DIR}/network-id-index.json`).toString('utf8')) as {
    edgeIds: string[];
  };
  return { ...ids, networkRevisionId: FIXTURE_NET, keys, edgeIds: index.edgeIds };
}

/** A project item through the same builder the handlers use. */
export async function seedProjectItem(
  world: World,
  projectId: string,
  name = projectId,
): Promise<void> {
  await world.deps.db.put(
    projectToItem({
      schemaVersion: '1.0.0',
      projectId,
      createdBy: ADMIN_SUB,
      name,
      createdAt: T0,
    }),
  );
}

/**
 * Seeds the Demand_Pointer and Zone_Set_Pointer items a scenario needs. They stand
 * in for the `synthetic-demand` builder, which is not part of this spec: no demand
 * artifact exists, and nothing here is observed city data.
 */
export async function seedDemandPointer(
  world: World,
  ids: { projectId: string; areaId: string; networkRevisionId: string },
  demandRevisionId: string,
  zoneSetRevisionId: string,
): Promise<void> {
  const { projectId, areaId, networkRevisionId } = ids;
  await world.deps.db.put(
    zoneSetPointerToItem({
      schemaVersion: '1.0.0',
      projectId,
      areaId,
      zoneSetRevisionId,
      parentZoneSetRevisionId: null,
      networkRevisionId,
      manifestS3Key: `projects/${projectId}/areas/${areaId}/zone-sets/${zoneSetRevisionId}/manifest.json`,
      manifestChecksum: `sha256:${'0'.repeat(64)}`,
      status: 'READY',
      createdBy: ADMIN_SUB,
      createdAt: T0,
    }),
  );
  await world.deps.db.put({
    PK: `PROJECT#${projectId}`,
    SK: `DEMAND#${demandRevisionId}`,
    ProjectItemsPK: `PROJECTITEMS#${projectId}`,
    demandRevisionId,
    networkRevisionId,
    zoneSetRevisionId,
    status: 'READY',
    createdAt: T0,
  });
}
