// Messages between the Chunk_Loader and its Web Worker (design "Chunk_Loader and worker").
// The worker answers with a category only, never an error message or stack (8.7).
import type { DecodedChunk, RunId } from '@simtj/playback';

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
