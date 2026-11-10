// A Run over the committed Zona Río reference fixture (`fixtures/zona-rio`, read only): the
// roads document and the Network_Id_Index are the real ones, the patch set is the caller's.
// The network and demand artifacts are listed in the Run_Input_Manifest with the checksums of
// their manifests; the run-validator never reads them, the runner does.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  networkIdIndexKey,
  networkManifestKey,
  networkNetXmlKey,
  networkRoadsKey,
  demandManifestKey,
  demandRoutesKey,
  demandVtypesKey,
  parseContract,
  runInputKey,
  scenarioInterventionsKey,
  sha256Hex,
  type Run,
  type RunInputManifest,
} from '@simtj/contracts';
import { createdRun, CORRELATION_ID } from '../fakes.js';
import type { LifeWorld } from '../lifecycle-world.js';
import { seedRun, stateInputFor } from '../lifecycle-world.js';

export const ZONA_DIR = fileURLToPath(new URL('../../../../fixtures/zona-rio', import.meta.url));
export const PATCH_SET_DIR = fileURLToPath(new URL('../../fixtures/patch-sets', import.meta.url));

const read = (path: string): Uint8Array => new Uint8Array(readFileSync(path));
const sha = (bytes: Uint8Array): `sha256:${string}` => `sha256:${sha256Hex(bytes)}`;

export interface ZonaRun {
  readonly run: Run;
  readonly input: RunInputManifest;
  readonly state: Record<string, unknown>;
  readonly patchKey: string;
  readonly patchChecksum: string;
}

export function patchSetBytes(name: string): Uint8Array {
  return read(`${PATCH_SET_DIR}/${name}`);
}

/**
 * Seeds the objects, the ScenarioVersion item and a CREATED run for `patchBytes`.
 * `versionChecksum` overrides the checksum stored on the version (to model a mismatch).
 */
export async function seedZonaRun(
  w: LifeWorld,
  patchBytes: Uint8Array,
  options: { versionChecksum?: string; operationCount?: number; runId?: string } = {},
): Promise<ZonaRun> {
  const network = JSON.parse(readFileSync(`${ZONA_DIR}/reference/manifest.json`, 'utf8')) as Record<
    string,
    string
  >;
  const demand = JSON.parse(readFileSync(`${ZONA_DIR}/demand/manifest.json`, 'utf8')) as Record<
    string,
    string
  >;
  const projectId = network['projectId'] as string;
  const areaId = network['areaId'] as string;
  const networkRevisionId = network['networkRevisionId'] as string;
  const demandRevisionId = demand['demandRevisionId'] as string;
  const scenarioId = 'scn-fixture-zona-rio';
  const scenarioVersionId = 'v000001';
  const runId = options.runId ?? 'run-zonavalidate1';
  const net = { projectId, areaId, networkRevisionId };

  const roadsKey = networkRoadsKey(net);
  const indexKey = networkIdIndexKey(net);
  const roads = read(`${ZONA_DIR}/reference/roads.geojson`);
  const index = read(`${ZONA_DIR}/reference/network-id-index.json`);
  w.objects.seed(roadsKey, roads);
  w.objects.seed(indexKey, index);
  const patchKey = scenarioInterventionsKey({ projectId, scenarioId, scenarioVersionId });
  w.objects.seed(patchKey, patchBytes);
  const patchChecksum = sha(patchBytes);

  const networkManifestBytes = read(`${ZONA_DIR}/reference/manifest.json`);
  const demandManifestBytes = read(`${ZONA_DIR}/demand/manifest.json`);
  const stub = (n: number): `sha256:${string}` => `sha256:${String(n).repeat(64)}`;
  const outputPrefix = `projects/${projectId}/runs/${runId}/outputs/`;
  const parsed = parseContract('RunInputManifest', {
    schemaVersion: '1.0.0',
    runId,
    projectId,
    scenarioId,
    scenarioVersionId,
    networkRevisionId,
    demandRevisionId,
    interventionsChecksum: patchChecksum,
    seed: 42,
    durationSeconds: 600,
    maxRuntimeSeconds: 3000,
    maxUnroutableFraction: '0.02',
    telemetry: false,
    outputPrefix,
    correlationId: CORRELATION_ID,
    createdAt: '2026-01-01T00:00:00.000Z',
    artifacts: [
      { role: 'network', s3Key: networkNetXmlKey(net), checksum: stub(1) },
      {
        role: 'networkManifest',
        s3Key: networkManifestKey(net),
        checksum: sha(networkManifestBytes),
      },
      { role: 'roads', s3Key: roadsKey, checksum: sha(roads) },
      { role: 'patchSet', s3Key: patchKey, checksum: patchChecksum },
      {
        role: 'demandManifest',
        s3Key: demandManifestKey({ projectId, demandRevisionId }),
        checksum: sha(demandManifestBytes),
      },
      {
        role: 'vtypes',
        s3Key: demandVtypesKey({ projectId, demandRevisionId }),
        checksum: stub(2),
      },
      {
        role: 'routes',
        s3Key: demandRoutesKey({ projectId, demandRevisionId }),
        checksum: stub(3),
      },
    ],
  });
  if (!parsed.ok) throw new Error('test run input manifest is invalid');
  const inputKey = runInputKey({ projectId, runId, name: 'run-input.json' });
  w.objects.seed(inputKey, JSON.stringify(parsed.value));

  const operations = (JSON.parse(new TextDecoder().decode(patchBytes)) as { operations: unknown[] })
    .operations;
  await w.db.putItem({
    PK: `SCENARIO#${scenarioId}`,
    SK: `VERSION#${scenarioVersionId}`,
    schemaVersion: '1.0.0',
    versionId: scenarioVersionId,
    scenarioId,
    projectId,
    parentVersionId: null,
    networkRevisionId,
    demandRevisionId,
    interventionsS3Key: patchKey,
    interventionsChecksum: options.versionChecksum ?? patchChecksum,
    operationCount: options.operationCount ?? operations.length,
    createdBy: { kind: 'USER', userId: '11111111-2222-3333-4444-555555555555' },
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'READY',
  });
  const run = createdRun(runId, {
    projectId,
    scenarioId,
    scenarioVersionId,
    networkRevisionId,
    demandRevisionId,
    seed: 42,
    durationSeconds: 600,
    status: 'CREATED',
  });
  await seedRun(w, run);
  return { run, input: parsed.value, state: stateInputFor(run), patchKey, patchChecksum };
}
