// The worker's steps as a plain async function, so the worker file stays a thin shell and the same
// code runs in a browser test against a real DecompressionStream and crypto.subtle (8.4 to 8.7).
import { MAX_SIGNAL_CHUNK_BYTES } from '@simtj/contracts';
import { decodeChunk, decodeSignalChunk } from '@simtj/playback';
import { sha256Checksum } from './checksum';
import type {
  SignalWorkerFailureCategory,
  SignalWorkerRequest,
  SignalWorkerResponse,
  WorkerFailureCategory,
  WorkerRequest,
  WorkerResponse,
} from './worker-protocol';

const GZIP_MAGIC = [0x1f, 0x8b] as const;

function startsWithGzipMagic(bytes: ArrayBuffer): boolean {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  return head.length === 2 && head[0] === GZIP_MAGIC[0] && head[1] === GZIP_MAGIC[1];
}

async function gunzipText(bytes: ArrayBuffer): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

/** Typed-array buffers of a decoded chunk, each once, for the transfer list. */
export function transferablesOf(response: WorkerResponse): ArrayBuffer[] {
  if (!response.ok) return [];
  const seen = new Set<ArrayBuffer>();
  for (const track of response.chunk.tracks) {
    for (const array of [track.times, track.lon, track.lat, track.speedMps, track.headingDeg]) {
      if (array.buffer instanceof ArrayBuffer) seen.add(array.buffer);
    }
  }
  return [...seen];
}

export async function decodeChunkBytes(
  request: WorkerRequest,
  now: () => number,
): Promise<WorkerResponse> {
  const fail = (category: WorkerFailureCategory): WorkerResponse => ({
    id: request.id,
    ok: false,
    category,
  });
  // An object served with Content-Encoding: gzip arrives already decompressed: no magic bytes.
  if (!startsWithGzipMagic(request.bytes)) return fail('PLAYBACK_CHECKSUM_MISMATCH');
  const actual = await sha256Checksum(request.bytes);
  if (actual !== request.expectedChecksum) return fail('PLAYBACK_CHECKSUM_MISMATCH');
  const started = now();
  let json: unknown;
  try {
    json = JSON.parse(await gunzipText(request.bytes));
  } catch {
    return fail('PLAYBACK_CHUNK_INVALID');
  }
  const decoded = decodeChunk(json, request.runId);
  if (!decoded.ok) return fail('PLAYBACK_CHUNK_INVALID');
  return {
    id: request.id,
    ok: true,
    chunk: decoded.chunk,
    unknownVehicleTypes: [...decoded.unknownVehicleTypes],
    decodeMs: now() - started,
  };
}

/** Gunzip to text, stopping as soon as the output passes `limit` bytes (a decompression bomb). */
async function gunzipTextLimited(bytes: ArrayBuffer, limit: number): Promise<string | null> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** Typed-array buffers of a decoded signal chunk, for the transfer list. */
export function signalTransferablesOf(response: SignalWorkerResponse): ArrayBuffer[] {
  if (!response.ok) return [];
  const seen = new Set<ArrayBuffer>();
  for (const signal of response.chunk.signals.values()) {
    if (signal.times.buffer instanceof ArrayBuffer) seen.add(signal.times.buffer);
  }
  return [...seen];
}

/** The signal steps: checksum, gunzip under the size ceiling, parse, contract, run, revision, tlsIds. */
export async function decodeSignalBytes(
  request: SignalWorkerRequest,
  now: () => number,
): Promise<SignalWorkerResponse> {
  const fail = (category: SignalWorkerFailureCategory): SignalWorkerResponse => ({
    id: request.id,
    kind: 'signal',
    ok: false,
    category,
  });
  if (!startsWithGzipMagic(request.bytes)) return fail('PLAYBACK_SIGNAL_CHECKSUM_MISMATCH');
  const actual = await sha256Checksum(request.bytes);
  if (actual !== request.expectedChecksum) return fail('PLAYBACK_SIGNAL_CHECKSUM_MISMATCH');
  const started = now();
  let json: unknown;
  try {
    const text = await gunzipTextLimited(request.bytes, MAX_SIGNAL_CHUNK_BYTES);
    if (text === null) return fail('PLAYBACK_SIGNAL_CHUNK_INVALID');
    json = JSON.parse(text);
  } catch {
    return fail('PLAYBACK_SIGNAL_CHUNK_INVALID');
  }
  const decoded = decodeSignalChunk(json, {
    runId: request.runId,
    networkRevisionId: request.networkRevisionId,
    knownTlsIds: new Set(request.knownTlsIds),
  });
  if (!decoded.ok) return fail('PLAYBACK_SIGNAL_CHUNK_INVALID');
  return {
    id: request.id,
    kind: 'signal',
    ok: true,
    chunk: decoded.chunk,
    decodeMs: now() - started,
  };
}
