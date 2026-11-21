// `ChunkWorkerPort` wraps the module worker and is injectable for tests (task 15.1).
import type {
  AnyWorkerRequest,
  AnyWorkerResponse,
  SignalWorkerRequest,
  SignalWorkerResponse,
  WorkerRequest,
  WorkerResponse,
} from './worker-protocol';

export interface ChunkWorkerPort {
  /** Transfers `request.bytes`. Resolves with the worker's answer. */
  decode: (request: Omit<WorkerRequest, 'id'>) => Promise<WorkerResponse>;
  /** The same worker, for a signal chunk (3d-sumo-scene 8.2). */
  decodeSignal: (
    request: Omit<SignalWorkerRequest, 'id' | 'kind'>,
  ) => Promise<SignalWorkerResponse>;
  terminate: () => void;
}

export function createChunkWorkerPort(): ChunkWorkerPort {
  const worker = new Worker(new URL('./chunk-worker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<
    number,
    { signal: boolean; resolve: (response: AnyWorkerResponse) => void }
  >();
  let nextId = 1;
  worker.onmessage = (event: MessageEvent<AnyWorkerResponse>) => {
    const entry = pending.get(event.data.id);
    pending.delete(event.data.id);
    entry?.resolve(event.data);
  };
  const failAll = (): void => {
    for (const [id, entry] of pending) {
      entry.resolve(
        entry.signal
          ? { id, kind: 'signal', ok: false, category: 'PLAYBACK_SIGNAL_CHUNK_INVALID' }
          : { id, ok: false, category: 'PLAYBACK_CHUNK_INVALID' },
      );
    }
    pending.clear();
  };
  worker.onerror = failAll;
  const send = <R extends AnyWorkerResponse>(
    request: AnyWorkerRequest,
    signal: boolean,
  ): Promise<R> =>
    new Promise<R>((resolve) => {
      pending.set(request.id, {
        signal,
        resolve: (r) => {
          resolve(r as R);
        },
      });
      worker.postMessage(request, [request.bytes]);
    });
  return {
    decode(request) {
      const id = nextId;
      nextId += 1;
      return send<WorkerResponse>({ ...request, id } satisfies WorkerRequest, false);
    },
    decodeSignal(request) {
      const id = nextId;
      nextId += 1;
      return send<SignalWorkerResponse>(
        { ...request, id, kind: 'signal' } satisfies SignalWorkerRequest,
        true,
      );
    },
    terminate() {
      worker.terminate();
      failAll();
    },
  };
}
