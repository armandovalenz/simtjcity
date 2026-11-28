// Chunk_Decoder (Requirements 3.6, 8.6, 8.7, 8.10, 12.2). Turns an unknown JSON
// value into typed-array tracks, validating it against the TrajectoryChunk
// contract first. Pure: no I/O, no time.
import {
  RENDERED_VEHICLE_TYPES,
  parseContract,
  type ContractIssues,
  type RunId,
  type TrajectoryChunk,
} from '@simtj/contracts';

export type { RunId };

export interface DecodedTrack {
  readonly vehicleId: string;
  /** Open string, pattern-checked by the contract (A-16). */
  readonly vehicleType: string;
  /** Seconds, strictly increasing (RF-10). */
  readonly times: Float64Array;
  readonly lon: Float64Array;
  readonly lat: Float64Array;
  readonly speedMps: Float64Array;
  /** Normalized to [0, 360). */
  readonly headingDeg: Float64Array;
  /**
   * Largest time difference between consecutive frames that the Interpolator will
   * bridge. Set by the decoder to `GAP_FACTOR * sampleIntervalSeconds`; absent means
   * no gap guard (hand-built tracks).
   */
  readonly maxGapSeconds?: number;
}

/** Consecutive frames further apart than this many sample intervals are a gap (4.13). */
export const GAP_FACTOR = 1.5;

export interface DecodedChunk {
  readonly runId: RunId;
  readonly chunkIndex: number;
  readonly startSimTimeSeconds: number;
  readonly endSimTimeSeconds: number;
  readonly sampleIntervalSeconds: number;
  readonly frameCount: number;
  readonly tracks: readonly DecodedTrack[];
}

export type DecodeResult =
  | { ok: true; chunk: DecodedChunk; unknownVehicleTypes: ReadonlyMap<string, number> }
  | {
      ok: false;
      category: 'PLAYBACK_CHUNK_INVALID';
      reason: 'CONTRACT' | 'RUN_MISMATCH';
      issues?: ContractIssues;
    };

/** `((deg % 360) + 360) % 360`, with `-0` mapped to `0`; an in-range value is unchanged (3.6). */
export function normalizeHeading(deg: number): number {
  // A value already in range is returned untouched: the modulo form would round a
  // tiny positive heading up to 360 and then to 0, changing a decoded value.
  if (deg > 0 && deg < 360) return deg;
  const n = ((deg % 360) + 360) % 360;
  return n === 0 ? 0 : n;
}

const RENDERED = new Set<string>(RENDERED_VEHICLE_TYPES);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Heading pre-pass on a shallow copy: the contract rejects a heading outside
 * [0, 360), so a 3.6 normalization after parsing would never see one. Only finite
 * headings are rewritten; anything else is left for the contract to reject.
 */
function normalizeHeadings(input: unknown): unknown {
  if (!isRecord(input) || !Array.isArray(input['vehicles'])) return input;
  const vehicles: unknown[] = (input['vehicles'] as unknown[]).map((vehicle) => {
    if (!isRecord(vehicle) || !Array.isArray(vehicle['frames'])) return vehicle;
    const frames: unknown[] = (vehicle['frames'] as unknown[]).map((frame: unknown): unknown => {
      if (!Array.isArray(frame) || frame.length !== 5) return frame;
      const heading: unknown = frame[4];
      if (typeof heading !== 'number' || !Number.isFinite(heading)) return frame;
      const copy = [...(frame as unknown[])];
      copy[4] = normalizeHeading(heading);
      return copy;
    });
    return { ...vehicle, frames };
  });
  return { ...input, vehicles };
}

/** Decodes one stored chunk for `expectedRunId`. Never throws for bad input. */
export function decodeChunk(input: unknown, expectedRunId: RunId): DecodeResult {
  const parsed = parseContract('TrajectoryChunk', normalizeHeadings(input));
  if (!parsed.ok) {
    return {
      ok: false,
      category: 'PLAYBACK_CHUNK_INVALID',
      reason: 'CONTRACT',
      issues: parsed.issues,
    };
  }
  const value = parsed.value;
  if (value.runId !== expectedRunId) {
    return { ok: false, category: 'PLAYBACK_CHUNK_INVALID', reason: 'RUN_MISMATCH' };
  }
  const unknownVehicleTypes = new Map<string, number>();
  let frameCount = 0;
  const tracks = value.vehicles.map((vehicle): DecodedTrack => {
    const n = vehicle.frames.length;
    const times = new Float64Array(n);
    const lon = new Float64Array(n);
    const lat = new Float64Array(n);
    const speedMps = new Float64Array(n);
    const headingDeg = new Float64Array(n);
    vehicle.frames.forEach((frame, i) => {
      times[i] = frame[0];
      lon[i] = frame[1];
      lat[i] = frame[2];
      speedMps[i] = frame[3];
      headingDeg[i] = frame[4];
    });
    frameCount += n;
    if (!RENDERED.has(vehicle.vehicleType)) {
      unknownVehicleTypes.set(
        vehicle.vehicleType,
        (unknownVehicleTypes.get(vehicle.vehicleType) ?? 0) + 1,
      );
    }
    return {
      vehicleId: vehicle.vehicleId,
      vehicleType: vehicle.vehicleType,
      times,
      lon,
      lat,
      speedMps,
      headingDeg,
      maxGapSeconds: GAP_FACTOR * value.sampleIntervalSeconds,
    };
  });
  return {
    ok: true,
    chunk: {
      runId: value.runId,
      chunkIndex: value.chunkIndex,
      startSimTimeSeconds: value.startSimTimeSeconds,
      endSimTimeSeconds: value.endSimTimeSeconds,
      sampleIntervalSeconds: value.sampleIntervalSeconds,
      frameCount,
      tracks,
    },
    unknownVehicleTypes,
  };
}

/** Test inverse of `decodeChunk` (Property 8). Production code does not call it. */
export function encodeDecodedChunk(c: DecodedChunk, schemaVersion: string): TrajectoryChunk {
  return {
    schemaVersion,
    runId: c.runId,
    chunkIndex: c.chunkIndex,
    startSimTimeSeconds: c.startSimTimeSeconds,
    endSimTimeSeconds: c.endSimTimeSeconds,
    sampleIntervalSeconds: c.sampleIntervalSeconds,
    vehicles: c.tracks.map((t) => ({
      vehicleId: t.vehicleId,
      vehicleType: t.vehicleType,
      frames: Array.from(t.times, (time, i) => [
        time,
        t.lon[i] as number,
        t.lat[i] as number,
        t.speedMps[i] as number,
        t.headingDeg[i] as number,
      ]),
    })),
  };
}
