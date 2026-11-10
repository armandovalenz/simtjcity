// Track window (Requirements 4.7, 4.8). Merges the decoded chunks of one
// contiguous chunk-index run so a vehicle that crosses a chunk boundary keeps its
// bracketing frames.
import type { DecodedChunk, DecodedTrack } from './decoder.js';

export interface TrackWindow {
  /** One track per `vehicleId`, frames merged across the chunks, strictly increasing in time. */
  readonly tracks: readonly DecodedTrack[];
  readonly startSimTimeSeconds: number;
  readonly endSimTimeSeconds: number;
  readonly chunkIndexes: readonly number[];
}

/** Splits sorted chunks into runs of consecutive `chunkIndex` values. */
function contiguousRuns(sorted: readonly DecodedChunk[]): DecodedChunk[][] {
  const runs: DecodedChunk[][] = [];
  for (const chunk of sorted) {
    const current = runs[runs.length - 1];
    const previous = current?.[current.length - 1];
    if (
      current !== undefined &&
      previous !== undefined &&
      chunk.chunkIndex === previous.chunkIndex + 1
    ) {
      current.push(chunk);
    } else if (previous?.chunkIndex !== chunk.chunkIndex) {
      runs.push([chunk]);
    }
  }
  return runs;
}

interface Builder {
  vehicleType: string;
  times: number[];
  lon: number[];
  lat: number[];
  speedMps: number[];
  headingDeg: number[];
}

/**
 * Builds the window from the longest contiguous run of chunk indexes (the first
 * one on a tie); chunks outside that run are ignored. The caller passes the
 * chunks around the current time, so that run is the one that matters.
 */
export function buildTrackWindow(chunks: readonly DecodedChunk[]): TrackWindow {
  const sorted = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
  let run: DecodedChunk[] = [];
  for (const candidate of contiguousRuns(sorted)) {
    if (candidate.length > run.length) run = candidate;
  }
  if (run.length === 0) {
    return { tracks: [], startSimTimeSeconds: 0, endSimTimeSeconds: 0, chunkIndexes: [] };
  }
  const builders = new Map<string, Builder>();
  for (const chunk of run) {
    for (const track of chunk.tracks) {
      let b = builders.get(track.vehicleId);
      if (b === undefined) {
        b = {
          vehicleType: track.vehicleType,
          times: [],
          lon: [],
          lat: [],
          speedMps: [],
          headingDeg: [],
        };
        builders.set(track.vehicleId, b);
      }
      for (let i = 0; i < track.times.length; i += 1) {
        const time = track.times[i] as number;
        const last = b.times[b.times.length - 1];
        // A frame on a shared chunk boundary may appear twice; keep times strictly increasing.
        if (last !== undefined && time <= last) continue;
        b.times.push(time);
        b.lon.push(track.lon[i] as number);
        b.lat.push(track.lat[i] as number);
        b.speedMps.push(track.speedMps[i] as number);
        b.headingDeg.push(track.headingDeg[i] as number);
      }
    }
  }
  const tracks: DecodedTrack[] = [];
  for (const [vehicleId, b] of builders) {
    tracks.push({
      vehicleId,
      vehicleType: b.vehicleType,
      times: Float64Array.from(b.times),
      lon: Float64Array.from(b.lon),
      lat: Float64Array.from(b.lat),
      speedMps: Float64Array.from(b.speedMps),
      headingDeg: Float64Array.from(b.headingDeg),
    });
  }
  const first = run[0] as DecodedChunk;
  const last = run[run.length - 1] as DecodedChunk;
  return {
    tracks,
    startSimTimeSeconds: first.startSimTimeSeconds,
    endSimTimeSeconds: last.endSimTimeSeconds,
    chunkIndexes: run.map((c) => c.chunkIndex),
  };
}
