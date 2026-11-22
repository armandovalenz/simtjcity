// Signal artifact checks for `verifyRunOutputs` (3d-sumo-scene Requirement 7.2, 7.3). A signal
// chunk is a trajectory-style artifact: its checksum is verified with every other
// `artifactChecksums` entry, and here its content is checked against the run. Pure over bytes
// and an `ObjectReader`; nothing reads the clock or the network.
import { gunzipSync } from 'node:zlib';
import {
  MAX_NETWORK_GEOMETRY_BYTES,
  MAX_SIGNAL_CHUNK_BYTES,
  networkGeometryKey,
  parseContract,
  parseKey,
  type ResultManifest,
  type RunInputManifest,
} from '@simtj/contracts';

/** What a signal chunk must say about itself (`manifest.signalStateChunks[k]` and the run). */
export interface ExpectedSignalChunk {
  readonly runId: string;
  readonly networkRevisionId: string;
  readonly chunkIndex: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

/** The outcome of reading one signal chunk: valid for this run and window, and its `tlsId`s. */
export interface SignalChunkOutcome {
  readonly valid: boolean;
  readonly tlsIds: readonly string[];
}

const INVALID: SignalChunkOutcome = { valid: false, tlsIds: [] };

/**
 * True (with the chunk's `tlsId` list) when `gz` gunzips within `MAX_SIGNAL_CHUNK_BYTES` into a
 * `SignalStateChunk` of this run and network revision whose index and window equal the
 * manifest's entry for it.
 */
export function checkSignalChunk(
  gz: Uint8Array,
  expected: ExpectedSignalChunk,
): SignalChunkOutcome {
  let json: unknown;
  try {
    const text = gunzipSync(gz, { maxOutputLength: MAX_SIGNAL_CHUNK_BYTES });
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(text));
  } catch {
    return INVALID;
  }
  const chunk = parseContract('SignalStateChunk', json);
  if (!chunk.ok) return INVALID;
  const c = chunk.value;
  const matches =
    c.runId === expected.runId &&
    c.networkRevisionId === expected.networkRevisionId &&
    c.chunkIndex === expected.chunkIndex &&
    c.startSeconds === expected.startSeconds &&
    c.endSeconds === expected.endSeconds;
  return matches ? { valid: true, tlsIds: c.signals.map((s) => s.tlsId) } : INVALID;
}

/** The window each manifest signal key must describe, by position (`chunkIndex` = position + 1). */
export function expectedSignalChunks(
  manifest: ResultManifest,
  run: { readonly runId: string; readonly networkRevisionId: string },
): Map<string, ExpectedSignalChunk> {
  const expected = new Map<string, ExpectedSignalChunk>();
  const keys = manifest.signalStateKeys ?? [];
  const windows = manifest.signalStateChunks ?? [];
  keys.forEach((key, k) => {
    const window = windows[k];
    if (window === undefined) return;
    expected.set(key, {
      runId: run.runId,
      networkRevisionId: run.networkRevisionId,
      chunkIndex: window.chunkIndex,
      startSeconds: window.startSeconds,
      endSeconds: window.endSeconds,
    });
  });
  return expected;
}

/**
 * The `tlsId` of every signalized junction and traffic-light connection of the run's network
 * revision, from its `network-geometry.json`; `undefined` when the geometry cannot be used for
 * the cross-check (absent, over `MAX_NETWORK_GEOMETRY_BYTES`, not JSON, of another revision, or
 * without the arrays). The area comes from the run's `network` input key, which the Run_Input_
 * Manifest records. An unusable geometry skips the cross-check; it never accepts a foreign
 * `tlsId` the geometry would have rejected.
 */
export async function readGeometryTlsIds(
  reader: { get(key: string): Promise<Uint8Array | null> },
  input: Pick<RunInputManifest, 'artifacts' | 'networkRevisionId'>,
): Promise<ReadonlySet<string> | undefined> {
  const network = input.artifacts.find((a) => a.role === 'network');
  const parsed = network === undefined ? null : parseKey(network.s3Key);
  const areaId = parsed?.args['areaId'];
  const projectId = parsed?.args['projectId'];
  if (areaId === undefined || projectId === undefined) return undefined;
  let key: string;
  try {
    key = networkGeometryKey({
      projectId,
      areaId,
      networkRevisionId: input.networkRevisionId,
    });
  } catch {
    return undefined;
  }
  const bytes = await reader.get(key);
  if (bytes === null || bytes.byteLength > MAX_NETWORK_GEOMETRY_BYTES) return undefined;
  let document: unknown;
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  if (typeof document !== 'object' || document === null) return undefined;
  const geometry = document as {
    networkRevisionId?: unknown;
    junctions?: unknown;
    connections?: unknown;
  };
  if (
    geometry.networkRevisionId !== input.networkRevisionId ||
    !Array.isArray(geometry.junctions) ||
    !Array.isArray(geometry.connections)
  ) {
    return undefined;
  }
  const ids = new Set<string>();
  const items: unknown[] = [
    ...(geometry.junctions as unknown[]),
    ...(geometry.connections as unknown[]),
  ];
  for (const item of items) {
    const tlsId = (item as { tlsId?: unknown } | null)?.tlsId;
    if (typeof tlsId === 'string') ids.add(tlsId);
  }
  return ids;
}
