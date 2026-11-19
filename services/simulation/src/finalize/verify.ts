// verifyRunOutputs (design "run-finalizer" step 4; Requirements 5.3 to 5.8, 16.4). Exit code
// zero proves nothing: a run is SUCCEEDED only when the manifest, its checksums, every listed
// artifact, the fingerprint and the identity fields all check out. The checks run in a fixed
// order and stop at the first failure, so the failure message names exactly one check.
import { createHash } from 'node:crypto';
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
import {
  checkSignalChunk,
  expectedSignalChunks,
  readGeometryTlsIds,
  type ExpectedSignalChunk,
} from './signals.js';

export type VerifyCheck =
  | 'MANIFEST_MISSING'
  | 'MANIFEST_CHECKSUM'
  | 'MANIFEST_CONTRACT'
  | 'ARTIFACT_MISSING'
  | 'ARTIFACT_CHECKSUM'
  | 'METRICS_CONTRACT'
  | 'TRAJECTORY_CONTRACT'
  | 'EDGE_METRICS_CONTRACT'
  | 'SIGNAL_CONTRACT'
  | 'SIGNAL_UNKNOWN_TLS'
  | 'FINGERPRINT'
  | 'FIELD_MISMATCH'
  | 'FAKE_ENGINE';

/** Reads one object by key; `null` when it does not exist. */
export interface ObjectReader {
  get(key: string): Promise<Uint8Array | null>;
  /** Opens one object as a byte stream; `null` when it does not exist. */
  open(key: string): Promise<AsyncIterable<Uint8Array> | null>;
}

/** An `ObjectReader` over in-memory bytes (tests and local tools). */
export function bytesReader(files: ReadonlyMap<string, Uint8Array>): ObjectReader {
  return {
    get: (key) => Promise.resolve(files.get(key) ?? null),
    open: (key) => {
      const body = files.get(key);
      if (body === undefined) return Promise.resolve(null);
      return Promise.resolve(
        (async function* (): AsyncGenerator<Uint8Array> {
          await Promise.resolve();
          yield body;
        })(),
      );
    },
  };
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

/**
 * Artifacts are verified with this many in flight. Each in-flight chunk holds its compressed
 * bytes plus one gunzipped copy, so peak memory is bounded by this constant, not by the
 * number or total size of the outputs.
 */
export const CHUNK_VERIFY_CONCURRENCY = 4;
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

type ArtifactOutcome =
  | { readonly status: 'missing' }
  | { readonly status: 'checksum' }
  | {
      readonly status: 'ok';
      readonly body?: Uint8Array;
      readonly chunkValid?: boolean;
      /** A signal chunk: valid for this run and window, with the `tlsId`s it holds. */
      readonly signal?: { readonly valid: boolean; readonly tlsIds: readonly string[] };
    };

/** True when a trajectory chunk gunzips within bounds and is a TrajectoryChunk of this run. */
function chunkIsValid(gz: Uint8Array, runId: string): boolean {
  try {
    const json = gunzipSync(gz, { maxOutputLength: MAX_CHUNK_BYTES });
    const chunk = parseContract('TrajectoryChunk', parseJson(json));
    return chunk.ok && chunk.value.runId === runId;
  } catch {
    return false;
  }
}

/**
 * Streams one object into a SHA-256 hash. Bytes are retained only when the caller needs them
 * (`keep` for small metrics files, `chunkRunId` for a trajectory chunk that is validated and
 * then released). An object with no retention needs memory for one stream buffer only.
 */
async function verifyArtifact(
  reader: ObjectReader,
  key: string,
  expected: string,
  need: {
    readonly keep: boolean;
    readonly chunkRunId: string | undefined;
    readonly signal?: ExpectedSignalChunk | undefined;
  },
): Promise<ArtifactOutcome> {
  const stream = await reader.open(key);
  if (stream === null) return { status: 'missing' };
  const hash = createHash('sha256');
  const parts: Uint8Array[] = [];
  const retain = need.keep || need.chunkRunId !== undefined || need.signal !== undefined;
  for await (const part of stream) {
    hash.update(part);
    if (retain) parts.push(part);
  }
  if (`sha256:${hash.digest('hex')}` !== expected) return { status: 'checksum' };
  if (!retain) return { status: 'ok' };
  const body = Buffer.concat(parts);
  if (need.signal !== undefined) {
    return { status: 'ok', signal: checkSignalChunk(body, need.signal) };
  }
  if (need.chunkRunId !== undefined) {
    return { status: 'ok', chunkValid: chunkIsValid(body, need.chunkRunId) };
  }
  return { status: 'ok', body };
}

/** Every key the manifest names must sit under the run's Output_Prefix. */
function keysOutsidePrefix(manifest: ResultManifest, prefix: string): string[] {
  const keys = [
    ...(manifest.metricsKey === undefined ? [] : [manifest.metricsKey]),
    ...manifest.trajectoryKeys,
    ...(manifest.edgeMetricsKey === undefined ? [] : [manifest.edgeMetricsKey]),
    ...(manifest.signalStateKeys ?? []),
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

  // 4. ARTIFACT_MISSING / ARTIFACT_CHECKSUM, for every artifactChecksums entry. Each object is
  // hashed while it streams, a few at a time. Only the metrics files are retained for the
  // contract checks below; a trajectory chunk is validated as soon as its checksum matches and
  // is then dropped, so memory does not grow with the number of chunks.
  const trajectorySet = new Set(manifest.trajectoryKeys);
  const signalWindows = expectedSignalChunks(manifest, run);
  const outcomes = await mapLimited(manifest.artifactChecksums, CHUNK_VERIFY_CONCURRENCY, (entry) =>
    verifyArtifact(reader, entry.s3Key, entry.checksum, {
      keep: entry.s3Key === manifest.metricsKey || entry.s3Key === manifest.edgeMetricsKey,
      chunkRunId: trajectorySet.has(entry.s3Key) ? run.runId : undefined,
      signal: signalWindows.get(entry.s3Key),
    }),
  );
  if (outcomes.some((o) => o.status === 'missing')) {
    return fail('ARTIFACT_MISSING', 'a listed output object is missing');
  }
  if (outcomes.some((o) => o.status === 'checksum')) {
    return fail('ARTIFACT_CHECKSUM', 'a listed output object does not match its checksum');
  }
  const bodies = new Map<string, Uint8Array>();
  const chunkOk = new Map<string, boolean>();
  const signalTlsIds = new Set<string>();
  const signalChecks: { readonly valid: boolean }[] = [];
  manifest.artifactChecksums.forEach((entry, index) => {
    const outcome = outcomes[index];
    if (outcome?.status !== 'ok') return;
    if (outcome.body !== undefined) bodies.set(entry.s3Key, outcome.body);
    if (outcome.chunkValid !== undefined) chunkOk.set(entry.s3Key, outcome.chunkValid);
    if (outcome.signal !== undefined) {
      signalChecks.push(outcome.signal);
      if (outcome.signal.valid) outcome.signal.tlsIds.forEach((id) => signalTlsIds.add(id));
    }
  });

  // 5. METRICS_CONTRACT
  const metricsBody =
    manifest.metricsKey === undefined ? undefined : bodies.get(manifest.metricsKey);
  if (metricsBody === undefined) return fail('METRICS_CONTRACT', 'metrics.json is not available');
  const metrics = parseContract('RunMetrics', parseJson(metricsBody));
  if (!metrics.ok || metrics.value.runId !== run.runId) {
    return fail('METRICS_CONTRACT', 'metrics.json is not a RunMetrics for this run');
  }

  // 6. TRAJECTORY_CONTRACT: every chunk was gunzipped and parsed during step 4.
  if (manifest.trajectoryKeys.some((key) => chunkOk.get(key) !== true)) {
    return fail('TRAJECTORY_CONTRACT', 'a trajectory chunk is not a valid TrajectoryChunk');
  }

  // 6a. SIGNAL_CONTRACT (3d-sumo-scene 7.2, 7.3): every listed signal key was checked during
  // step 4 (checksum) and its content against the run, the revision and the manifest window.
  // The contract (step 3) already requires one checksum entry per key and ordered, non-
  // overlapping ranges inside `durationSeconds`. `signalStateKeys` absent or `[]` is not an error.
  const signalKeys = manifest.signalStateKeys ?? [];
  if (signalKeys.length > 0) {
    if (
      signalChecks.some((check) => !check.valid) ||
      signalKeys.some((key) => !signalWindows.has(key))
    ) {
      return fail('SIGNAL_CONTRACT', 'a signal chunk is not a valid SignalStateChunk of this run');
    }
    // Each `tlsId` must be a signalized junction of the revision's NetworkGeometry. Without a
    // usable geometry the cross-check is skipped, and the chunk's signal count must still equal
    // the manifest's `inputSummary.signalizedJunctionCount` when the manifest records it.
    const known = await readGeometryTlsIds(reader, input);
    if (known !== undefined && [...signalTlsIds].some((id) => !known.has(id))) {
      return fail('SIGNAL_UNKNOWN_TLS', 'a signal chunk names a traffic light the network lacks');
    }
    const expectedCount = manifest.inputSummary?.signalizedJunctionCount;
    if (expectedCount !== undefined && signalTlsIds.size !== expectedCount) {
      return fail(
        'SIGNAL_CONTRACT',
        'the signal chunks do not match the signalized junction count',
      );
    }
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
