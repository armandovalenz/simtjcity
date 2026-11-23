// `GeometryWorkerPort` wraps the module worker and is injectable for tests.
import type { GeometryRequest, GeometryResponse } from './geometry-protocol';

export interface GeometryWorkerPort {
  /** Transfers `request.bytes`. Resolves with the worker's answer. */
  process: (request: Omit<GeometryRequest, 'id'>) => Promise<GeometryResponse>;
  terminate: () => void;
}

export function createGeometryWorkerPort(): GeometryWorkerPort {
  const worker = new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<number, (response: GeometryResponse) => void>();
  let nextId = 1;
  worker.onmessage = (event: MessageEvent<GeometryResponse>) => {
    const resolve = pending.get(event.data.id);
    pending.delete(event.data.id);
    resolve?.(event.data);
  };
  const failAll = (): void => {
    for (const [id, resolve] of pending) resolve({ id, ok: false, reason: 'NOT_JSON' });
    pending.clear();
  };
  worker.onerror = failAll;
  return {
    process(request) {
      const id = nextId;
      nextId += 1;
      return new Promise<GeometryResponse>((resolve) => {
        pending.set(id, resolve);
        worker.postMessage({ ...request, id } satisfies GeometryRequest, [request.bytes]);
      });
    },
    terminate() {
      worker.terminate();
      failAll();
    },
  };
}
