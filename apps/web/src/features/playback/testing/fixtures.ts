// Test fixtures for the playback feature (test use only). The chunk and the manifest are the FAKE
// baseline written by the Python runner's `--engine fake` (see fixtures/baseline-fake/README.md).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseContract, type ContractOf } from '@simtj/contracts';

const here = dirname(fileURLToPath(import.meta.url));

export type Run = ContractOf<'Run'>;
export type RunResultsView = ContractOf<'RunResultsView'>;

export const FAKE_CHUNK_PATH = join(here, 'fixtures', 'baseline-fake', 'trajectories-0001.json.gz');

export function fakeChunkBytes(): ArrayBuffer {
  const buffer = readFileSync(FAKE_CHUNK_PATH);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

export const FAKE_RUN_ID = 'run-local-42-d6864ce0';
export const CORRELATION_ID = '50a4ef84-8744-584e-95cf-f1a044695e5d';
export const PRESIGNED_URL =
  'https://fixture.invalid/chunk-1.json.gz?X-Amz-Signature=fake0000&X-Amz-Expires=300';

function manifestJson(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(here, 'fixtures', 'baseline-fake', 'manifest.json'), 'utf8'),
  ) as Record<string, unknown>;
}

/** A Run consistent with the fake manifest. */
export function fakeRun(over: Record<string, unknown> = {}): Run {
  const manifest = manifestJson();
  const key = (manifest['trajectoryKeys'] as string[])[0] ?? '';
  const raw = {
    schemaVersion: '1.0.0',
    runId: FAKE_RUN_ID,
    projectId: 'prj-fixture-zona-rio',
    scenarioId: 'scn-fixture-zona-rio',
    scenarioVersionId: 'v000001',
    networkRevisionId: manifest['networkRevisionId'],
    demandRevisionId: manifest['demandRevisionId'],
    seed: 42,
    durationSeconds: 120,
    status: 'SUCCEEDED',
    idempotencyKey: 'idem-0123456789abcdef',
    correlationId: CORRELATION_ID,
    createdBy: '11111111-2222-3333-4444-555555555555',
    createdAt: '2026-11-01T09:00:00Z',
    updatedAt: '2026-11-01T09:10:00.500Z',
    resultManifestS3Key: key.replace('trajectories-0001.json.gz', 'manifest.json'),
    runFingerprint: manifest['runFingerprint'],
    ...over,
  };
  const parsed = parseContract('Run', raw);
  if (!parsed.ok) throw new Error(`fake run fixture is not a valid Run: ${JSON.stringify(parsed)}`);
  return parsed.value;
}

export function fakeResultsView(
  over: {
    manifest?: Record<string, unknown>;
    urls?: Array<{ s3Key: string; url: string; expiresAt: string }>;
  } = {},
): RunResultsView {
  const manifest = { ...manifestJson(), ...over.manifest };
  const key = (manifest['trajectoryKeys'] as string[])[0] ?? '';
  const raw = {
    run: fakeRun(),
    manifest,
    urls: over.urls ?? [{ s3Key: key, url: PRESIGNED_URL, expiresAt: '2026-11-01T09:15:00Z' }],
  };
  const parsed = parseContract('RunResultsView', raw);
  if (!parsed.ok) throw new Error(`fake results fixture is not valid: ${JSON.stringify(parsed)}`);
  return parsed.value;
}
