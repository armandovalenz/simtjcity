// Signals controller (Requirements 8 to 10, 16.3). Plans signal chunks with the 3d-playback chunk
// planner, loads them through the shared chunk worker (`kind: 'signal'`), keeps at most 4 decoded
// chunks, reads head states ONLY from the Signal_Timeline at the Simulation_Clock time, and reports
// the heads whose appearance changed. A checksum, contract or fetch failure ends in Poles_Only_Mode
// and never stops the clock. There is no code path here that derives a state from vehicles, speeds,
// time of day or a fixed cycle (16.3): `signals-controller.test.ts` checks that statically.
import {
  chooseEvictions,
  countAppearances,
  deriveSceneMode,
  diffHeads,
  headAppearances,
  planChunks,
  SIGNAL_CACHE_CAPACITY,
  statesAt,
  type Appearance,
  type ChunkKnowledge,
  type ChunkRange,
  type DecodedSignalChunk,
  type SceneMode,
} from '@simtj/playback';
import type { ApiClient } from '../../../shared/api/api-client';
import type { ClientLogger } from '../../../shared/logging/types';
import type { ChunkWorkerPort } from '../chunks/worker-port';
import type { RunResultsView } from '../chunks/types';
import { runsResults } from '../endpoints';
import { buildPlaybackLog, type PlaybackLogCategory } from '../logging';
import type { HeadRef } from './geometry-protocol';

export type SignalFailure = 'checksum' | 'invalid' | 'fetch';

export interface SignalsSnapshot {
  /** `STATES`, `POLES_ONLY` or `NO_SIGNALS` (geometry is present whenever a controller exists). */
  mode: SceneMode;
  /** The chunk for the current time is not decoded yet (8.5). */
  loading: boolean;
  failure: SignalFailure | null;
  counts: Readonly<Record<Appearance, number>>;
  headCount: number;
}

export type HeadChange = { headId: string; appearance: Appearance };

export interface SignalsControllerDeps {
  api: ApiClient;
  fetchFn: typeof fetch;
  worker: ChunkWorkerPort;
  logger: ClientLogger;
  runId: string;
  networkRevisionId: string;
  correlationId: string;
  view: RunResultsView;
  heads: readonly HeadRef[];
  knownTlsIds: ReadonlySet<string>;
  /** Receives the heads that changed since the last call (8.8). */
  onChanges: (changes: readonly HeadChange[]) => void;
}

export interface SignalsController {
  /** Call per rendered frame and after a seek, step or loop with the Simulation_Clock time. */
  update(timeSeconds: number, seekTarget?: number): void;
  snapshot(): SignalsSnapshot;
  onChange(fn: () => void): () => void;
  dispose(): void;
}

export function createSignalsController(d: SignalsControllerDeps): SignalsController {
  const manifest = d.view.manifest;
  const keys = manifest.signalStateKeys;
  const ranges = manifest.signalStateChunks ?? [];
  const known = new Map<number, ChunkRange>(
    ranges.map((r) => [
      r.chunkIndex,
      {
        chunkIndex: r.chunkIndex,
        startSimTimeSeconds: r.startSeconds,
        endSimTimeSeconds: r.endSeconds,
      },
    ]),
  );
  let failure: SignalFailure | null = null;
  const baseMode = (): SceneMode =>
    deriveSceneMode({
      geometry: 'present',
      signalStateKeys: keys,
      signalsVerified: failure === null,
    });

  const cache = new Map<number, DecodedSignalChunk>();
  const inflight = new Map<number, AbortController>();
  const refreshed = new Set<number>();
  const listeners = new Set<() => void>();
  let urls = new Map(d.view.urls.map((u) => [u.s3Key, u.url]));
  let refreshing: Promise<RunResultsView | null> | null = null;
  let current = new Map<string, Appearance>(d.heads.map((h) => [h.headId, 'unknown']));
  let lastT = 0;
  let loading = false;
  let outOfRangeLogged = false;
  let disposed = false;
  const isDisposed = (): boolean => disposed;
  const headList = d.heads.map((h) => ({
    headId: h.headId,
    tlsId: h.tlsId,
    tlsLinkIndex: h.tlsLinkIndex,
    // Position and bearing are not needed to read a state.
    fromLaneId: '',
    position: [0, 0] as const,
    bearingDeg: 0,
  }));

  const log = (category: PlaybackLogCategory, fields: Parameters<typeof buildPlaybackLog>[1]) => {
    d.logger.log(
      buildPlaybackLog(category, {
        runId: d.runId,
        networkRevisionId: d.networkRevisionId,
        correlationId: d.correlationId,
        ...fields,
      }),
    );
  };
  const notify = (): void => {
    if (disposed) return;
    for (const fn of [...listeners]) fn();
  };
  const knowledge = (): ChunkKnowledge => ({
    chunkCount: keys?.length ?? 0,
    durationSeconds: manifest.durationSeconds,
    known,
    lastFrameTime: new Map(),
  });
  const coveringChunk = (t: number): DecodedSignalChunk | undefined => {
    const lastIndex = keys?.length ?? 0;
    for (const c of cache.values()) {
      const last = c.chunkIndex === lastIndex;
      if (t >= c.startSeconds && (t < c.endSeconds || (last && t <= c.endSeconds))) return c;
    }
    return undefined;
  };

  /** Every head to `unknown` once, and nothing animates afterwards (10.3). */
  const toPolesOnly = (kind: SignalFailure): void => {
    if (failure !== null || disposed) return;
    failure = kind;
    for (const c of inflight.values()) c.abort();
    inflight.clear();
    cache.clear();
    loading = false;
    const unknown = new Map<string, Appearance>(d.heads.map((h) => [h.headId, 'unknown']));
    const changes = diffHeads(current, unknown);
    current = unknown;
    if (changes.length > 0) d.onChanges(changes);
    notify();
  };

  const refreshUrls = (): Promise<RunResultsView | null> => {
    refreshing ??= d.api
      .send(runsResults, { params: { runId: d.runId }, correlationId: d.correlationId })
      .then((r) => (r.ok ? r.data : null))
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  };

  const download = async (
    index: number,
    key: string,
    signal: AbortSignal,
  ): Promise<ArrayBuffer | null> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const url = urls.get(key);
      if (url === undefined) return null;
      let response: Response;
      try {
        response = await d.fetchFn(url, {
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal,
        });
      } catch {
        return null;
      }
      if (response.ok) return response.arrayBuffer();
      if (response.status === 403 && !refreshed.has(index)) {
        // Expired presigned URL: one refresh per chunk, same rule as trajectory chunks.
        refreshed.add(index);
        const next = await refreshUrls();
        if (signal.aborted || next === null) return null;
        urls = new Map(next.urls.map((u) => [u.s3Key, u.url]));
        continue;
      }
      return null;
    }
    return null;
  };

  const loadChunk = async (index: number): Promise<void> => {
    const key = keys?.[index - 1];
    if (key === undefined) return;
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    inflight.set(index, controller);
    try {
      const bytes = await download(index, key, controller.signal);
      if (isAborted() || isDisposed()) return;
      if (bytes === null) {
        log('PLAYBACK_CHUNK_FETCH_FAILED', { chunkIndex: index });
        toPolesOnly('fetch');
        return;
      }
      const expected = manifest.artifactChecksums.find((c) => c.s3Key === key)?.checksum ?? '';
      const answer = await d.worker.decodeSignal({
        bytes,
        expectedChecksum: expected,
        runId: d.runId,
        networkRevisionId: d.networkRevisionId,
        knownTlsIds: [...d.knownTlsIds],
      });
      if (isAborted() || isDisposed()) return;
      if (!answer.ok) {
        if (answer.category === 'PLAYBACK_SIGNAL_CHECKSUM_MISMATCH') {
          log('PLAYBACK_SIGNAL_CHECKSUM_MISMATCH', { chunkIndex: index });
          toPolesOnly('checksum');
        } else {
          log('PLAYBACK_SIGNAL_CHUNK_INVALID', { chunkIndex: index });
          toPolesOnly('invalid');
        }
        return;
      }
      if (answer.chunk.chunkIndex !== index) {
        log('PLAYBACK_SIGNAL_CHUNK_INVALID', { chunkIndex: index });
        toPolesOnly('invalid');
        return;
      }
      cache.set(index, answer.chunk);
      // Apply at once: a seek must show the new time's states as soon as its chunk decodes (8.7).
      apply(lastT);
    } finally {
      inflight.delete(index);
    }
  };

  function apply(t: number): void {
    if (failure !== null || disposed) return;
    const chunk = coveringChunk(t);
    if (chunk === undefined) {
      if (!loading) {
        loading = true;
        notify();
      }
      return;
    }
    const wasLoading = loading;
    loading = false;
    const { appearances, outOfRange } = headAppearances(headList, statesAt(chunk, t));
    if (!outOfRangeLogged && outOfRange.length > 0) {
      outOfRangeLogged = true;
      log('PLAYBACK_SIGNAL_LINK_OUT_OF_RANGE', { tlsId: outOfRange[0] as string });
    }
    const changes = diffHeads(current, appearances);
    current = new Map(appearances);
    if (changes.length > 0) d.onChanges(changes);
    if (changes.length > 0 || wasLoading) notify();
  }

  return {
    update(timeSeconds, seekTarget) {
      if (disposed || failure !== null || baseMode() !== 'STATES') return;
      lastT = timeSeconds;
      const plan = planChunks(knowledge(), timeSeconds, seekTarget);
      const wanted = new Set([...plan.required, ...plan.seek, ...plan.prefetch]);
      const incoming = [...wanted].filter((i) => !cache.has(i) && !inflight.has(i));
      const drop = chooseEvictions(
        [...cache.values()].map((c) => known.get(c.chunkIndex) as ChunkRange),
        timeSeconds,
        SIGNAL_CACHE_CAPACITY - incoming.length,
        wanted,
      );
      for (const i of drop) cache.delete(i);
      for (const i of incoming) void loadChunk(i);
      apply(timeSeconds);
    },
    snapshot() {
      const mode = baseMode();
      return {
        mode,
        loading,
        failure,
        counts: countAppearances(current),
        headCount: d.heads.length,
      };
    },
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    dispose() {
      disposed = true;
      for (const c of inflight.values()) c.abort();
      inflight.clear();
      cache.clear();
      listeners.clear();
      urls = new Map();
    },
  };
}
