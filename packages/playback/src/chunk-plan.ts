// Chunk planner (Requirements 8.2, 8.3, 8.9). Decides which chunk indexes to have
// decoded for the playhead and which cached chunks to drop. Pure.
import { CHUNK_CACHE_CAPACITY, PREFETCH_WINDOW_SECONDS } from './constants.js';

export interface ChunkRange {
  chunkIndex: number;
  startSimTimeSeconds: number;
  endSimTimeSeconds: number;
}

export interface ChunkKnowledge {
  /** Chunks are numbered 1..chunkCount. */
  chunkCount: number;
  durationSeconds: number;
  /** Time ranges learned from decoded chunks (or from the manifest, X-01). */
  known: ReadonlyMap<number, ChunkRange>;
  /** Largest frame time of each decoded chunk. */
  lastFrameTime: ReadonlyMap<number, number>;
}

export interface ChunkPlan {
  /** Chunk containing `t`, plus the next one when `t` is past the last frame of the first. */
  required: readonly number[];
  /** Chunk under the seek target. */
  seek: readonly number[];
  /** Chunks overlapping (t, t + PREFETCH_WINDOW_SECONDS]. */
  prefetch: readonly number[];
  /** Interpolated guesses while a range is unknown (PB-4, X-01). */
  probes: readonly number[];
}

/** 0 inside [start, end), else the gap to the nearer bound. */
export function chunkDistance(r: ChunkRange, t: number): number {
  if (t < r.startSimTimeSeconds) return r.startSimTimeSeconds - t;
  if (t >= r.endSimTimeSeconds) return t - r.endSimTimeSeconds;
  return 0;
}

const inRange = (k: ChunkKnowledge, i: number): boolean => i >= 1 && i <= k.chunkCount;

/**
 * Finds the chunk index containing `time`. Returns `{ index }` when a known range
 * contains it, else `{ probe }`: an index interpolated by time between the nearest
 * known ranges, bounded so repeated probes converge.
 */
function locate(k: ChunkKnowledge, time: number): { index: number } | { probe: number } {
  let lowerBound = 1;
  let upperBound = k.chunkCount;
  let lowerRange: ChunkRange | undefined;
  let upperRange: ChunkRange | undefined;
  for (const r of k.known.values()) {
    if (time >= r.startSimTimeSeconds && time < r.endSimTimeSeconds) return { index: r.chunkIndex };
    if (r.endSimTimeSeconds <= time && r.chunkIndex >= lowerBound) {
      lowerBound = Math.min(k.chunkCount, r.chunkIndex + 1);
      lowerRange = r;
    }
    if (r.startSimTimeSeconds > time && r.chunkIndex <= upperBound) {
      upperBound = Math.max(1, r.chunkIndex - 1);
      upperRange = r;
    }
  }
  // The last chunk ends at the duration: a time at or past it belongs to the last chunk.
  const lastKnown = k.known.get(k.chunkCount);
  if (lastKnown !== undefined && time >= lastKnown.endSimTimeSeconds)
    return { index: k.chunkCount };
  if (lowerBound >= upperBound) return { probe: Math.min(Math.max(lowerBound, 1), k.chunkCount) };
  const t0 = lowerRange === undefined ? 0 : lowerRange.endSimTimeSeconds;
  const t1 = upperRange === undefined ? k.durationSeconds : upperRange.startSimTimeSeconds;
  const fraction = t1 > t0 ? Math.min(1, Math.max(0, (time - t0) / (t1 - t0))) : 0.5;
  // Interpolate by time, but keep the guess in the middle half of a wide interval so every
  // probe removes at least a quarter of the candidates: a cold seek stays logarithmic.
  const width = upperBound - lowerBound;
  let guess = lowerBound + Math.floor(fraction * width);
  if (width >= 4) {
    guess = Math.min(
      upperBound - Math.floor(width / 4),
      Math.max(lowerBound + Math.floor(width / 4), guess),
    );
  }
  return { probe: Math.min(upperBound, Math.max(lowerBound, guess)) };
}

export function planChunks(
  k: ChunkKnowledge,
  t: number,
  seekTarget?: number,
  loop?: boolean,
): ChunkPlan {
  const required: number[] = [];
  const seek: number[] = [];
  const prefetch: number[] = [];
  const probes: number[] = [];
  if (k.chunkCount < 1 || !Number.isFinite(t)) return { required, seek, prefetch, probes };

  const seen = new Set<number>();
  const add = (list: number[], i: number): void => {
    if (!inRange(k, i) || seen.has(i)) return;
    if (seen.size >= CHUNK_CACHE_CAPACITY) return;
    seen.add(i);
    list.push(i);
  };

  const here = locate(k, t);
  if ('index' in here) {
    add(required, here.index);
    const lastFrame = k.lastFrameTime.get(here.index);
    const range = k.known.get(here.index);
    if (
      lastFrame !== undefined &&
      range !== undefined &&
      t > lastFrame &&
      t < range.endSimTimeSeconds
    ) {
      add(required, here.index + 1);
    }
  } else {
    add(probes, here.probe);
    seen.delete(here.probe);
    // A probe is required work too: the playhead cannot render without it.
    add(required, here.probe);
  }

  if (seekTarget !== undefined && Number.isFinite(seekTarget)) {
    const there = locate(k, seekTarget);
    add(seek, 'index' in there ? there.index : there.probe);
  }

  // Prefetch: every chunk overlapping (t, t + window], walking forward by index.
  const windowEnd = t + PREFETCH_WINDOW_SECONDS;
  const start = 'index' in here ? here.index : here.probe;
  for (let i = start + 1; i <= k.chunkCount && seen.size < CHUNK_CACHE_CAPACITY; i += 1) {
    const r = k.known.get(i);
    if (r !== undefined) {
      if (r.startSimTimeSeconds > windowEnd) break;
      if (r.endSimTimeSeconds <= t) continue;
    } else {
      // An unknown range starts where the previous chunk ends; without that, stop.
      const prev = k.known.get(i - 1);
      if (prev === undefined || prev.endSimTimeSeconds > windowEnd) break;
    }
    add(prefetch, i);
  }

  // Loop-aware prefetch (18.8): the window past the end wraps to the start of the run.
  if (loop === true && windowEnd > k.durationSeconds && k.durationSeconds > 0) {
    const wrappedEnd = windowEnd - k.durationSeconds;
    for (let i = 1; i <= k.chunkCount && seen.size < CHUNK_CACHE_CAPACITY; i += 1) {
      const r = k.known.get(i);
      if (r !== undefined) {
        if (r.startSimTimeSeconds > wrappedEnd) break;
      } else if (i > 1) {
        const prev = k.known.get(i - 1);
        if (prev === undefined || prev.endSimTimeSeconds > wrappedEnd) break;
      }
      add(prefetch, i);
    }
  }
  return { required, seek, prefetch, probes };
}

/**
 * Chunk indexes to drop so that at most `capacity` of `cached` remain; the caller
 * passes the capacity left after reserving room for the incoming chunks.
 * Farthest first (`chunkDistance` descending, then `chunkIndex` descending); pinned
 * chunks are never dropped.
 */
export function chooseEvictions(
  cached: readonly ChunkRange[],
  t: number,
  capacity: number,
  pinned: ReadonlySet<number>,
): number[] {
  const excess = cached.length - capacity;
  if (excess <= 0) return [];
  return cached
    .filter((r) => !pinned.has(r.chunkIndex))
    .map((r) => ({ index: r.chunkIndex, distance: chunkDistance(r, t) }))
    .sort((a, b) => b.distance - a.distance || b.index - a.index)
    .slice(0, excess)
    .map((e) => e.index);
}
