// Messages between the Chunk_Loader and its Web Worker (design "Chunk_Loader and worker").
// The worker answers with a category only, never an error message or stack (8.7).
import type { DecodedChunk, DecodedSignalChunk, RunId } from '@simtj/playback';

export interface WorkerRequest {
  id: number;
  bytes: ArrayBuffer;
  expectedChecksum: string;
  runId: RunId;
}

export type WorkerFailureCategory = 'PLAYBACK_CHECKSUM_MISMATCH' | 'PLAYBACK_CHUNK_INVALID';

export type WorkerResponse =
  | {
      id: number;
      ok: true;
      chunk: DecodedChunk;
      unknownVehicleTypes: [string, number][];
      decodeMs: number;
    }
  | { id: number; ok: false; category: WorkerFailureCategory };

// 3d-sumo-scene (Requirement 8.2): signal chunks go through the same worker as trajectory chunks,
// with `kind: 'signal'`. No second worker exists.

export interface SignalWorkerRequest {
  id: number;
  kind: 'signal';
  bytes: ArrayBuffer;
  expectedChecksum: string;
  runId: RunId;
  networkRevisionId: string;
  /** Every `tlsId` of the NetworkGeometry; a chunk naming another one is invalid (8.4). */
  knownTlsIds: string[];
}

export type SignalWorkerFailureCategory =
  'PLAYBACK_SIGNAL_CHECKSUM_MISMATCH' | 'PLAYBACK_SIGNAL_CHUNK_INVALID';

export type SignalWorkerResponse =
  | { id: number; kind: 'signal'; ok: true; chunk: DecodedSignalChunk; decodeMs: number }
  | { id: number; kind: 'signal'; ok: false; category: SignalWorkerFailureCategory };

export type AnyWorkerRequest = WorkerRequest | SignalWorkerRequest;
export type AnyWorkerResponse = WorkerResponse | SignalWorkerResponse;
