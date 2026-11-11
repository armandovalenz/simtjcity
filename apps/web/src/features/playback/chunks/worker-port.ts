// `ChunkWorkerPort` wraps the module worker and is injectable for tests (task 15.1).
import type { WorkerRequest, WorkerResponse } from './worker-protocol';

export interface ChunkWorkerPort {
  /** Transfers `request.bytes`. Resolves with the worker's answer. */
  decode: (request: Omit<WorkerRequest, 'id'>) => Promise<WorkerResponse>;
  terminate: () => void;
}

export function createChunkWorkerPort(): ChunkWorkerPort {
  const worker = new Worker(new URL('./chunk-worker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<number, (response: WorkerResponse) => void>();
  let nextId = 1;
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const resolve = pending.get(event.data.id);
    pending.delete(event.data.id);
    resolve?.(event.data);
  };
  const failAll = (): void => {
    for (const [id, resolve] of pending) {
      resolve({ id, ok: false, category: 'PLAYBACK_CHUNK_INVALID' });
    }
    pending.clear();
  };
  worker.onerror = failAll;
  return {
    decode(request) {
      const id = nextId;
      nextId += 1;
      return new Promise<WorkerResponse>((resolve) => {
        pending.set(id, resolve);
        worker.postMessage({ ...request, id } satisfies WorkerRequest, [request.bytes]);
      });
    },
    terminate() {
      worker.terminate();
      failAll();
    },
  };
}
