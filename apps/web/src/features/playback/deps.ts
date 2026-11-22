// Injected production dependencies (task 20.4). Tests pass fakes; `createProductionDeps` binds the
// browser globals once so no module below reads `window` timers or `fetch` directly.
import { createChunkWorkerPort, type ChunkWorkerPort } from './chunks/worker-port';
import { createGeometryWorkerPort, type GeometryWorkerPort } from './scene/geometry-worker-port';

/** The part of `MediaQueryList` the playback feature uses; the listener methods are optional for fakes. */
export interface MediaQueryLike {
  matches: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

export interface PlaybackDeps {
  fetchFn: typeof fetch;
  createWorker: () => ChunkWorkerPort;
  /** The scene geometry worker (3d-sumo-scene 4.4). Absent in jsdom tests: the scene is skipped. */
  createGeometryWorker?: () => GeometryWorkerPort;
  raf: (cb: (timestampMs: number) => void) => number;
  caf: (handle: number) => void;
  nowMs: () => number;
  /** Calls `fn` every `ms`; returns the stop function. */
  every: (fn: () => void, ms: number) => () => void;
  matchMedia: ((query: string) => MediaQueryLike) | undefined;
}

export function createProductionDeps(): PlaybackDeps {
  return {
    fetchFn: (input, init) => fetch(input, init),
    createWorker: createChunkWorkerPort,
    createGeometryWorker: createGeometryWorkerPort,
    raf: (cb) => requestAnimationFrame(cb),
    caf: (h) => {
      cancelAnimationFrame(h);
    },
    nowMs: () => performance.now(),
    every: (fn, ms) => {
      const id = setInterval(fn, ms);
      return () => {
        clearInterval(id);
      };
    },
    matchMedia: typeof window.matchMedia === 'function' ? (q) => window.matchMedia(q) : undefined,
  };
}
