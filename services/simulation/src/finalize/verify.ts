// verifyRunOutputs (design "run-finalizer" step 4; Requirements 5.3 to 5.8, 16.4). Exit code
// zero proves nothing: a run is SUCCEEDED only when the manifest, its checksums, every listed
// artifact, the fingerprint and the identity fields all check out. The checks run in a fixed
// order and stop at the first failure, so the failure message names exactly one check.
import { gunzipSync } from 'node:zlib';
import {
  computeRunFingerprint,
  parseContract,
  runResultManifestKey,
  sha256Hex,
  type ResultManifest,
  type Run,
  type RunInputManifest,
  type Sha256Checksum,
} from '@simtj/contracts';

export type VerifyCheck =
  | 'MANIFEST_MISSING'
  | 'MANIFEST_CHECKSUM'
  | 'MANIFEST_CONTRACT'
  | 'ARTIFACT_MISSING'
  | 'ARTIFACT_CHECKSUM'
  | 'METRICS_CONTRACT'
  | 'TRAJECTORY_CONTRACT'
  | 'EDGE_METRICS_CONTRACT'
  | 'FINGERPRINT'
  | 'FIELD_MISMATCH'
  | 'FAKE_ENGINE';

/** Reads one object by key; `null` when it does not exist. */
export interface ObjectReader {
  get(key: string): Promise<Uint8Array | null>;
}

export type VerifyResult =
  | { readonly ok: true; readonly manifest: ResultManifest; readonly fingerprint: Sha256Checksum }
  | { readonly ok: false; readonly check: VerifyCheck; readonly detail: string };

export interface VerifyInput {
  readonly run: Pick<
    Run,
    | 'runId'
    | 'projectId'
    | 'scenarioVersionId'
    | 'networkRevisionId'
    | 'demandRevisionId'
    | 'seed'
    | 'durationSeconds'
    | 'correlationId'
  >;
  readonly input: RunInputManifest;
  /** `Run.resultManifestChecksum`, set by the runner after the manifest upload (SL-9). */
  readonly expectedManifestChecksum: string | null;
  readonly reader: ObjectReader;
  /** True only in test harnesses; the production handler passes the literal `false` (16.4). */
  readonly allowFakeEngine: boolean;
}

/** Chunks are verified with a concurrency of 8 (design). */
export const CHUNK_VERIFY_CONCURRENCY = 8;
/** Upper bound for one gunzipped chunk, so a decompression bomb cannot exhaust memory. */
export const MAX_CHUNK_BYTES = 256 * 1024 * 1024;

const fail = (check: VerifyCheck, detail: string): VerifyResult => ({ ok: false, check, detail });
const checksumOf = (bytes: Uint8Array): string => `sha256:${sha256Hex(bytes)}`;
const FAKE_SUFFIX = /-fake$/;

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

/** Runs `task` over `items` with at most `limit` in flight; the first failure wins. */
async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Every key the manifest names must sit under the run's Output_Prefix. */
function keysOutsidePrefix(manifest: ResultManifest, prefix: string): string[] {
  const keys = [
    ...(manifest.metricsKey === undefined ? [] : [manifest.metricsKey]),
    ...manifest.trajectoryKeys,
    ...(manifest.edgeMetricsKey === undefined ? [] : [manifest.edgeMetricsKey]),
    ...manifest.artifactChecksums.map((entry) => entry.s3Key),
    manifest.candidateIdMapKey,
    ...(manifest.unroutableTripsKey === undefined ? [] : [manifest.unroutableTripsKey]),
  ];
  return keys.filter((key) => !key.startsWith(prefix));
}

export async function verifyRunOutputs(i: VerifyInput): Promise<VerifyResult> {
  const { run, input, reader } = i;
  const manifestKey = runResultManifestKey({ projectId: run.projectId, runId: run.runId });
  const prefix = manifestKey.slice(0, manifestKey.length - 'manifest.json'.length);

  // 1. MANIFEST_MISSING
  const manifestBytes = await reader.get(manifestKey);
  if (manifestBytes === null) return fail('MANIFEST_MISSING', 'manifest.json is missing');

  // 2. MANIFEST_CHECKSUM (SL-9): the bytes must hash to the checksum the runner recorded.
  if (i.expectedManifestChecksum === null) {
    return fail('MANIFEST_CHECKSUM', 'no manifest checksum was recorded');
  }
  if (checksumOf(manifestBytes) !== i.expectedManifestChecksum) {
    return fail('MANIFEST_CHECKSUM', 'manifest.json does not match its recorded checksum');
  }

  // 3. MANIFEST_CONTRACT
  const parsedManifest = parseContract('ResultManifest', parseJson(manifestBytes));
  if (!parsedManifest.ok) return fail('MANIFEST_CONTRACT', 'manifest.json is not a ResultManifest');
  const manifest = parsedManifest.value;
  if (manifest.status !== 'SUCCEEDED') {
    return fail('MANIFEST_CONTRACT', 'the manifest does not report SUCCEEDED');
  }
  if (keysOutsidePrefix(manifest, prefix).length > 0) {
    return fail('MANIFEST_CONTRACT', 'the manifest names a key outside the output prefix');
  }

  // 4. ARTIFACT_MISSING / ARTIFACT_CHECKSUM, for every artifactChecksums entry. The bodies of
  // metrics and chunks are kept for the contract checks below.
  const bodies = new Map<string, Uint8Array>();
  for (const entry of manifest.artifactChecksums) {
    const body = await reader.get(entry.s3Key);
    if (body === null) return fail('ARTIFACT_MISSING', 'a listed output object is missing');
    if (checksumOf(body) !== entry.checksum) {
      return fail('ARTIFACT_CHECKSUM', 'a listed output object does not match its checksum');
    }
    if (
      entry.s3Key === manifest.metricsKey ||
      entry.s3Key === manifest.edgeMetricsKey ||
      manifest.trajectoryKeys.includes(entry.s3Key)
    ) {
      bodies.set(entry.s3Key, body);
    }
  }

  // 5. METRICS_CONTRACT
  const metricsBody =
    manifest.metricsKey === undefined ? undefined : bodies.get(manifest.metricsKey);
  if (metricsBody === undefined) return fail('METRICS_CONTRACT', 'metrics.json is not available');
  const metrics = parseContract('RunMetrics', parseJson(metricsBody));
  if (!metrics.ok || metrics.value.runId !== run.runId) {
    return fail('METRICS_CONTRACT', 'metrics.json is not a RunMetrics for this run');
  }

  // 6. TRAJECTORY_CONTRACT: gunzip and parse every chunk, 8 at a time.
  const chunkResults = await mapLimited(
    manifest.trajectoryKeys,
    CHUNK_VERIFY_CONCURRENCY,
    (key): Promise<boolean> => {
      const body = bodies.get(key);
      if (body === undefined) return Promise.resolve(false);
      try {
        const json = gunzipSync(body, { maxOutputLength: MAX_CHUNK_BYTES });
        const chunk = parseContract('TrajectoryChunk', parseJson(json));
        return Promise.resolve(chunk.ok && chunk.value.runId === run.runId);
      } catch {
        return Promise.resolve(false);
      }
    },
  );
  if (chunkResults.some((ok) => !ok)) {
    return fail('TRAJECTORY_CONTRACT', 'a trajectory chunk is not a valid TrajectoryChunk');
  }

  // 6b. EDGE_METRICS_CONTRACT (X-02): when the manifest names an edge metrics file it must be
  // checksum-covered (step 4), parse as EdgeMetrics and describe this run's network revision.
  // A manifest without `edgeMetricsKey` (older runs) is not an error.
  if (manifest.edgeMetricsKey !== undefined) {
    const edgeBody = bodies.get(manifest.edgeMetricsKey);
    const edgeMetrics =
      edgeBody === undefined ? undefined : parseContract('EdgeMetrics', parseJson(edgeBody));
    if (
      edgeMetrics === undefined ||
      !edgeMetrics.ok ||
      edgeMetrics.value.networkRevisionId !== run.networkRevisionId
    ) {
      return fail(
        'EDGE_METRICS_CONTRACT',
        'edge-metrics.json is not an EdgeMetrics for this network revision',
      );
    }
  }
  // 7. FINGERPRINT (5.6): recomputed from the Run_Input_Manifest and the manifest's engine.
  let fingerprint: Sha256Checksum;
  try {
    fingerprint = computeRunFingerprint({
      networkRevisionId: input.networkRevisionId,
      scenarioVersionId: input.scenarioVersionId,
      interventionsChecksum: input.interventionsChecksum,
      demandRevisionId: input.demandRevisionId,
      sumoVersion: manifest.sumoVersion,
      seed: input.seed,
      durationSeconds: input.durationSeconds,
      sumoConfigChecksum: manifest.sumoConfigChecksum,
    });
  } catch {
    return fail('FINGERPRINT', 'the fingerprint inputs are not valid');
  }
  if (fingerprint !== manifest.runFingerprint) {
    return fail('FINGERPRINT', 'the run fingerprint does not match its inputs');
  }

  // 8. FIELD_MISMATCH (5.7): the seven identity fields equal the Run item's.
  const mismatched =
    manifest.runId !== run.runId ||
    manifest.scenarioVersionId !== run.scenarioVersionId ||
    manifest.networkRevisionId !== run.networkRevisionId ||
    manifest.demandRevisionId !== run.demandRevisionId ||
    manifest.seed !== run.seed ||
    manifest.durationSeconds !== run.durationSeconds ||
    manifest.correlationId !== run.correlationId;
  if (mismatched) return fail('FIELD_MISMATCH', 'the manifest does not describe this run');

  // 9. FAKE_ENGINE (16.4)
  if (!i.allowFakeEngine && FAKE_SUFFIX.test(manifest.sumoVersion)) {
    return fail('FAKE_ENGINE', 'the manifest was written by the fake engine');
  }
  return { ok: true, manifest, fingerprint };
}
