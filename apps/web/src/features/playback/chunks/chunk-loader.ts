// Chunk_Loader (Requirement 8). Fetches the chunks around the playhead through presigned URLs,
// hands the bytes to the worker for checksum and decode, and keeps at most CHUNK_CACHE_CAPACITY
// decoded chunks. Presigned URLs live only in a module-local map: never in storage, the history,
// the logger or the bus (8.12).
import {
  buildTrackWindow,
  type RoadIndex,
  CHUNK_CACHE_CAPACITY,
  chooseEvictions,
  planChunks,
  type ChunkKnowledge,
  type ChunkRange,
  type DecodedChunk,
  type SimulationClock,
  type TrackWindow,
} from '@simtj/playback';
import type { ApiClient } from '../../../shared/api/api-client';
import type { ClientLogger } from '../../../shared/logging/types';
import { runsResults } from '../endpoints';
import { buildPlaybackLog, type PlaybackLogCategory } from '../logging';
import type { ChunkWorkerPort } from './worker-port';
import type { PlaybackFailure, Run, RunResultsView } from './types';

export interface ChunkLoaderDeps {
  api: ApiClient;
  fetchFn: typeof fetch;
  worker: ChunkWorkerPort;
  logger: ClientLogger;
  nowMs: () => number;
  run: Run;
  correlationId: string;
  clock: Pick<SimulationClock, 'setBlocked'>;
}

export interface ChunkLoader {
  open(): Promise<{ ok: true; view: RunResultsView } | { ok: false; failure: PlaybackFailure }>;
  /** Plans, evicts and fetches for the playhead `t` (and an optional seek target). */
  ensure(t: number, seekTarget?: number): void;
  /**
   * Contiguous window around the last `ensure` time. With a road index the window carries the
   * precomputed Road_Guard flags (Requirement 30); the guard cost is paid here, once per window.
   */
  window(roadIndex?: RoadIndex): TrackWindow | null;
  status(): { requiredReady: boolean; waitingChunkIndex: number | null };
  /** The failure that stopped playback, if any. */
  failure(): PlaybackFailure | null;
  /** Clears a fetch failure and re-runs `ensure` for the last time ("Try again"). */
  retry(): void;
  /** Largest `sampleIntervalSeconds` seen, for the clock. */
  sampleIntervalSeconds(): number | null;
  onChange(fn: () => void): () => void;
  /**
   * Bytes of the chunks the playhead needs right now: received so far, and expected when every one
   * of them has a trustworthy size (the Content-Length of a response without a content encoding),
   * else `null` (26.4). Counts only real bytes read from the response body.
   */
  progress(): ChunkProgress;
  /** Fires when bytes arrive; separate from `onChange` so a download does not re-plan chunks. */
  onProgress(fn: () => void): () => void;
  dispose(): void;
}

export interface ChunkProgress {
  loadedBytes: number;
  totalBytes: number | null;
}

interface UrlEntry {
  url: string;
  expiresAt: string;
}

export function createChunkLoader(d: ChunkLoaderDeps): ChunkLoader {
  const runId = d.run.runId;
  let view: RunResultsView | null = null;
  // Module-local by construction: a closure variable, never exposed (8.12).
  let urls = new Map<string, UrlEntry>();
  const cache = new Map<number, DecodedChunk>();
  const known = new Map<number, ChunkRange>();
  const lastFrameTime = new Map<number, number>();
  const inflight = new Map<number, AbortController>();
  const refreshed = new Set<number>();
  const listeners = new Set<() => void>();
  const progressListeners = new Set<() => void>();
  const sizes = new Map<number, { loaded: number; total: number | null }>();
  let refreshing: Promise<RunResultsView | PlaybackFailure> | null = null;
  let failure: PlaybackFailure | null = null;
  let lastT = 0;
  let lastSeek: number | undefined;
  let disposed = false;
  const isDisposed = (): boolean => disposed;
  let unknownTypeCount = 0;
  let unknownLogged = false;
  let sampleInterval: number | null = null;
  // One slot per road index (the guarded window and the unguarded one), so two callers that pass
  // different indexes never rebuild each other's window.
  const windowCaches = new Map<RoadIndex | undefined, { key: string; value: TrackWindow | null }>();

  const log = (category: PlaybackLogCategory, fields: Parameters<typeof buildPlaybackLog>[1]) => {
    d.logger.log(buildPlaybackLog(category, { runId, correlationId: d.correlationId, ...fields }));
  };

  const knowledge = (): ChunkKnowledge => ({
    chunkCount: view?.manifest.trajectoryKeys.length ?? 0,
    durationSeconds: view?.manifest.durationSeconds ?? 0,
    known,
    lastFrameTime,
  });

  const currentPlan = () => planChunks(knowledge(), lastT, lastSeek);

  const status = () => {
    const missing = currentPlan().required.filter((i) => !cache.has(i));
    return { requiredReady: missing.length === 0, waitingChunkIndex: missing[0] ?? null };
  };

  const changed = (): void => {
    if (disposed) return;
    d.clock.setBlocked(failure === null ? !status().requiredReady : true);
    for (const fn of [...listeners]) fn();
  };

  const fail = (f: PlaybackFailure): void => {
    if (failure !== null || disposed) return;
    failure = f;
    for (const controller of inflight.values()) controller.abort();
    inflight.clear();
    changed();
  };

  const replayFailure = (
    category:
      'PLAYBACK_CHECKSUM_MISMATCH' | 'PLAYBACK_CHUNK_INVALID' | 'PLAYBACK_CHUNK_FETCH_FAILED',
    httpStatus?: number,
  ): void => {
    log(category, httpStatus === undefined ? {} : { httpStatus });
    fail({
      kind: 'replay',
      category,
      correlationId: view?.manifest.correlationId ?? d.correlationId,
      ...(httpStatus === undefined ? {} : { httpStatus }),
    });
  };

  const readUrls = (v: RunResultsView): Map<string, UrlEntry> =>
    new Map(v.urls.map((u) => [u.s3Key, { url: u.url, expiresAt: u.expiresAt }]));

  const fetchResults = async (): Promise<RunResultsView | PlaybackFailure> => {
    const result = await d.api.send(runsResults, {
      params: { runId },
      correlationId: d.correlationId,
    });
    if (!result.ok) return { kind: 'api', error: result.error };
    return result.data;
  };

  const sameManifest = (a: RunResultsView, b: RunResultsView): boolean =>
    a.manifest.runFingerprint === b.manifest.runFingerprint &&
    a.manifest.trajectoryKeys.length === b.manifest.trajectoryKeys.length &&
    a.manifest.trajectoryKeys.every((k, i) => k === b.manifest.trajectoryKeys[i]);

  /** Single-flighted across chunks (8.8). */
  const refreshUrls = (): Promise<RunResultsView | PlaybackFailure> => {
    refreshing ??= fetchResults().finally(() => {
      refreshing = null;
    });
    return refreshing;
  };

  const rangeOf = (c: DecodedChunk): ChunkRange => ({
    chunkIndex: c.chunkIndex,
    startSimTimeSeconds: c.startSimTimeSeconds,
    endSimTimeSeconds: c.endSimTimeSeconds,
  });

  const evictFor = (incoming: number, wanted: ReadonlySet<number>): void => {
    const drop = chooseEvictions(
      [...cache.values()].map(rangeOf),
      lastT,
      CHUNK_CACHE_CAPACITY - incoming,
      wanted,
    );
    for (const index of drop) cache.delete(index);
  };

  const accept = (index: number, chunk: DecodedChunk, types: [string, number][]): void => {
    if (chunk.chunkIndex !== index) {
      replayFailure('PLAYBACK_CHUNK_INVALID');
      return;
    }
    const wanted = new Set([
      ...currentPlan().required,
      ...currentPlan().seek,
      ...currentPlan().prefetch,
      index,
    ]);
    cache.set(index, chunk);
    known.set(index, rangeOf(chunk));
    let last = chunk.startSimTimeSeconds;
    for (const track of chunk.tracks) {
      const t = track.times[track.times.length - 1];
      if (t !== undefined && t > last) last = t;
    }
    lastFrameTime.set(index, last);
    sampleInterval = Math.max(sampleInterval ?? 0, chunk.sampleIntervalSeconds);
    evictFor(0, wanted);
    for (const [, n] of types) unknownTypeCount += n;
    if (unknownTypeCount > 0 && !unknownLogged) {
      unknownLogged = true;
      log('PLAYBACK_UNKNOWN_VEHICLE_TYPE', { count: unknownTypeCount });
    }
    windowCaches.clear();
  };

  const notifyProgress = (): void => {
    if (disposed) return;
    for (const fn of [...progressListeners]) fn();
  };

  /** Reads the body chunk by chunk so the received bytes are real; falls back to one read. */
  const readBody = async (response: Response, index: number): Promise<ArrayBuffer> => {
    const header = response.headers.get('content-length') ?? null;
    const encoded = (response.headers.get('content-encoding') ?? 'identity') !== 'identity';
    const parsed = header === null ? Number.NaN : Number(header);
    const entry = {
      loaded: 0,
      total: !encoded && Number.isFinite(parsed) && parsed > 0 ? parsed : null,
    };
    sizes.set(index, entry);
    notifyProgress();
    const reader = response.body?.getReader();
    if (reader === undefined) {
      const whole = await response.arrayBuffer();
      entry.loaded = whole.byteLength;
      entry.total = whole.byteLength;
      notifyProgress();
      return whole;
    }
    const parts: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      entry.loaded += value.byteLength;
      notifyProgress();
    }
    const out = new Uint8Array(entry.loaded);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.byteLength;
    }
    entry.total = entry.loaded;
    notifyProgress();
    return out.buffer;
  };

  const download = async (
    index: number,
    key: string,
    signal: AbortSignal,
  ): Promise<ArrayBuffer | null> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const entry = urls.get(key);
      if (entry === undefined) {
        replayFailure('PLAYBACK_CHUNK_FETCH_FAILED');
        return null;
      }
      let response: Response;
      try {
        response = await d.fetchFn(entry.url, {
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal,
        });
      } catch {
        if (!signal.aborted) replayFailure('PLAYBACK_CHUNK_FETCH_FAILED');
        return null;
      }
      if (response.ok) return readBody(response, index);
      if (response.status === 403 && !refreshed.has(index)) {
        refreshed.add(index);
        const next = await refreshUrls();
        if (signal.aborted) return null;
        if ('kind' in next) {
          fail(next);
          return null;
        }
        if (view === null || !sameManifest(view, next)) {
          replayFailure('PLAYBACK_CHUNK_INVALID');
          return null;
        }
        urls = readUrls(next);
        log('PLAYBACK_RESULTS_REFRESHED', {});
        continue;
      }
      replayFailure('PLAYBACK_CHUNK_FETCH_FAILED', response.status);
      return null;
    }
    replayFailure('PLAYBACK_CHUNK_FETCH_FAILED', 403);
    return null;
  };

  const loadChunk = async (index: number): Promise<void> => {
    const current = view;
    if (current === null) return;
    const key = current.manifest.trajectoryKeys[index - 1];
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    inflight.set(index, controller);
    const started = d.nowMs();
    try {
      if (key === undefined) {
        replayFailure('PLAYBACK_CHUNK_FETCH_FAILED');
        return;
      }
      const bytes = await download(index, key, controller.signal);
      if (bytes === null || controller.signal.aborted) return;
      const expected = current.manifest.artifactChecksums.find((c) => c.s3Key === key)?.checksum;
      const answer = await d.worker.decode({
        bytes,
        expectedChecksum: expected ?? '',
        runId,
      });
      if (isAborted() || isDisposed()) return;
      if (!answer.ok) {
        replayFailure(answer.category);
        return;
      }
      accept(index, answer.chunk, answer.unknownVehicleTypes);
      log('PLAYBACK_CHUNK_LOADED', {
        chunkIndex: index,
        durationMs: d.nowMs() - started,
        decodeMs: answer.decodeMs,
      });
    } finally {
      inflight.delete(index);
      changed();
      // A newly learned range can change the plan (probes, prefetch): keep following the playhead.
      if (failure === null && !disposed && cache.has(index)) ensure(lastT, lastSeek);
    }
  };

  function ensure(t: number, seekTarget?: number): void {
    if (disposed || view === null || failure !== null) return;
    lastT = t;
    lastSeek = seekTarget;
    const plan = currentPlan();
    const wanted = [...plan.required, ...plan.seek, ...plan.prefetch];
    const incoming = wanted.filter((i) => !cache.has(i) && !inflight.has(i));
    evictFor(incoming.length, new Set(wanted));
    for (const index of incoming) void loadChunk(index);
    changed();
  }

  return {
    async open() {
      const first = await fetchResults();
      if ('kind' in first) return { ok: false, failure: first };
      const { manifest } = first;
      const labels = new Set<string>(manifest.labels);
      if (manifest.runId !== runId || !labels.has('SIMULATED') || !labels.has('SYNTHETIC_DEMAND')) {
        view = first;
        const invalid: PlaybackFailure = {
          kind: 'replay',
          category: 'PLAYBACK_CHUNK_INVALID',
          correlationId: manifest.correlationId,
        };
        log('PLAYBACK_CHUNK_INVALID', {});
        failure = invalid;
        return { ok: false, failure: invalid };
      }
      view = first;
      urls = readUrls(first);
      return { ok: true, view: first };
    },
    ensure,
    window(roadIndex) {
      const indexes = [...cache.keys()].sort((a, b) => a - b);
      const key = indexes.join(',');
      const cached = windowCaches.get(roadIndex);
      if (cached !== undefined && cached.key === key && key !== '') return cached.value;
      if (indexes.length === 0) return null;
      const required = currentPlan().required[0] ?? indexes[0] ?? 1;
      const anchor = cache.has(required)
        ? required
        : indexes.reduce((best, i) =>
            Math.abs(i - required) < Math.abs(best - required) ? i : best,
          );
      let from = anchor;
      let to = anchor;
      while (cache.has(from - 1)) from -= 1;
      while (cache.has(to + 1)) to += 1;
      const chunks: DecodedChunk[] = [];
      for (let i = from; i <= to; i += 1) {
        const chunk = cache.get(i);
        if (chunk !== undefined) chunks.push(chunk);
      }
      const value = buildTrackWindow(chunks, roadIndex === undefined ? {} : { roadIndex });
      windowCaches.set(roadIndex, { key, value });
      return value;
    },
    status,
    failure: () => failure,
    retry() {
      if (failure?.kind === 'replay' && failure.category === 'PLAYBACK_CHUNK_FETCH_FAILED') {
        failure = null;
        refreshed.clear();
        ensure(lastT, lastSeek);
      }
    },
    sampleIntervalSeconds: () => sampleInterval,
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    onProgress(fn) {
      progressListeners.add(fn);
      return () => {
        progressListeners.delete(fn);
      };
    },
    progress() {
      let loaded = 0;
      let total: number | null = 0;
      const required = currentPlan().required;
      for (const index of required) {
        const entry = sizes.get(index);
        if (entry === undefined) {
          total = null;
          continue;
        }
        loaded += entry.loaded;
        total = total === null || entry.total === null ? null : total + entry.total;
      }
      return { loadedBytes: loaded, totalBytes: required.length === 0 ? null : total };
    },
    dispose() {
      disposed = true;
      for (const controller of inflight.values()) controller.abort();
      inflight.clear();
      cache.clear();
      known.clear();
      lastFrameTime.clear();
      urls = new Map();
      view = null;
      listeners.clear();
      progressListeners.clear();
      sizes.clear();
      windowCaches.clear();
    },
  };
}
