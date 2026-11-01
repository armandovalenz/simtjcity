// Trajectory chunk (Requirements 1.1, 12.1–12.9; design "Run, results, events,
// trajectories", RF-10, A-24). One chunk of a run's replay: the vehicles active
// in a simulation-time window, each with a list of frames. Replay decodes any
// chunk the SUMO runner writes.
//
// `vehicleType` is an OPEN string matching `^[a-z][a-z0-9_]{0,31}$`, not a closed
// enum, so a value absent from `RENDERED_VEHICLE_TYPES` is still accepted (12.7,
// 12.8, A-24): a new SUMO vClass does not break decoding. A non-matching value
// is rejected (12.8).
//
// RF-10 (12.3–12.5):
// - `startSimTimeSeconds` < `endSimTimeSeconds` (reported at `/endSimTimeSeconds`);
// - each frame time is within `[start, end]` (at `/vehicles/{v}/frames/{f}/0`);
// - frame times within one vehicle are strictly increasing (same path, the
//   first frame that does not increase);
// - the total frame count over all vehicles is at most
//   MAX_FRAMES_PER_TRAJECTORY_CHUNK (at `/vehicles`);
// - `vehicleId` is unique across the chunk (at `/vehicles`).

import { z } from 'zod';
import {
  MAX_FRAMES_PER_TRAJECTORY_CHUNK,
  MAX_SIM_TIME_SECONDS,
} from '../constants/bounds.js';
import {
  boundedArray,
  boundedInt,
  boundedNumber,
  boundedNumberExclusiveMax,
  boundedPositiveNumber,
  boundedString,
} from '../primitives/bounded.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';

/** The open `vehicleType` pattern `^[a-z][a-z0-9_]{0,31}$` (12.7). Portable regex. */
export const VEHICLE_TYPE_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const VehicleTypeSchema = boundedString('MAX_VERSION_STRING_LENGTH', {
  min: 1,
  pattern: VEHICLE_TYPE_PATTERN,
});

/**
 * One frame (12.2): `[simTimeSeconds, longitude, latitude, speedMps, headingDeg]`.
 * Positions are `[lon, lat]` in WGS84, speed in [0, MAX_SPEED_MPS], heading in
 * [0, 360). The time is bounded by `MAX_SIM_TIME_SECONDS`; the in-range and
 * monotonicity rules are RF-10.
 */
export const TrajectoryFrameSchema = z.tuple([
  boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
  boundedNumber('MIN_LONGITUDE', 'MAX_LONGITUDE'),
  boundedNumber('MIN_LATITUDE', 'MAX_LATITUDE'),
  boundedNumber(0, 'MAX_SPEED_MPS'),
  boundedNumberExclusiveMax(0, 'MAX_HEADING_DEGREES'),
]);

export type TrajectoryFrame = z.infer<typeof TrajectoryFrameSchema>;

/** One vehicle's track within a chunk (12.2): an id, an open type and its frames. */
export const TrajectoryVehicleSchema = z.strictObject({
  vehicleId: SumoIdSchema,
  vehicleType: VehicleTypeSchema,
  frames: boundedArray(TrajectoryFrameSchema, 'MAX_FRAMES_PER_TRAJECTORY_CHUNK'),
});

export type TrajectoryVehicle = z.infer<typeof TrajectoryVehicleSchema>;

const TrajectoryChunkBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('TrajectoryChunk'),
  runId: ID_SCHEMAS.run,
  chunkIndex: boundedInt(1, 'MAX_TRAJECTORY_CHUNK_INDEX'),
  startSimTimeSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
  endSimTimeSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
  sampleIntervalSeconds: boundedPositiveNumber('MAX_SAMPLE_INTERVAL_SECONDS'),
  vehicles: boundedArray(TrajectoryVehicleSchema, 'MAX_VEHICLES_PER_TRAJECTORY_CHUNK'),
});

/**
 * A `TrajectoryChunk` (12.1), RF-10. Checks run in field order: the window order
 * first, then per vehicle the frame bounds and monotonicity, then the total
 * frame count, then the unique `vehicleId`. Each per-frame check runs only when
 * the window is well formed and the previous frame time is known, so a single
 * defect maps to a single issue (R-01).
 */
/** True when a sim-time value is within its own numeric bound, so a refinement
 * that reads it stays silent when the base bound already reported it (R-01). */
function simTimeInRange(n: number): boolean {
  return Number.isFinite(n) && n >= 0 && n <= MAX_SIM_TIME_SECONDS;
}

export const TrajectoryChunkSchema = TrajectoryChunkBaseSchema.superRefine((value, ctx) => {
  const { startSimTimeSeconds: start, endSimTimeSeconds: end } = value;
  // Guard: only compare the window endpoints when both are within range, so an
  // out-of-range start or end is one base defect, not two (R-01).
  const windowBoundsOk = simTimeInRange(start) && simTimeInRange(end);
  const windowOrdered = windowBoundsOk && start < end;
  if (windowBoundsOk && !windowOrdered) {
    addRefinementIssue(
      ctx,
      ['endSimTimeSeconds'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The chunk end time must be after its start time.',
    );
  }

  let totalFrames = 0;
  value.vehicles.forEach((vehicle, v) => {
    totalFrames += vehicle.frames.length;
    if (!windowOrdered) return; // the in-range check needs a well-formed window
    let previousTime: number | null = null;
    for (let f = 0; f < vehicle.frames.length; f += 1) {
      const frame = vehicle.frames[f];
      if (frame === undefined) continue;
      const time = frame[0];
      // Skip a frame whose time is out of its own numeric bound (R-01): the base
      // per-frame bound already reported it.
      if (!simTimeInRange(time)) continue;
      if (time < start || time > end) {
        addRefinementIssue(
          ctx,
          ['vehicles', v, 'frames', f, 0],
          { fieldCode: 'OUT_OF_RANGE' },
          'The frame time must be within the chunk window.',
        );
        break; // one issue per vehicle track keeps a single defect single
      }
      if (previousTime !== null && time <= previousTime) {
        addRefinementIssue(
          ctx,
          ['vehicles', v, 'frames', f, 0],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'Frame times within a vehicle must be strictly increasing.',
        );
        break;
      }
      previousTime = time;
    }
  });

  if (totalFrames > MAX_FRAMES_PER_TRAJECTORY_CHUNK) {
    addRefinementIssue(
      ctx,
      ['vehicles'],
      { fieldCode: 'TOO_MANY_ITEMS' },
      'The chunk has too many frames in total.',
    );
  }

  const seen = new Set<string>();
  let duplicate = false;
  for (const vehicle of value.vehicles) {
    if (seen.has(vehicle.vehicleId)) {
      duplicate = true;
      break;
    }
    seen.add(vehicle.vehicleId);
  }
  if (duplicate) {
    addRefinementIssue(
      ctx,
      ['vehicles'],
      { fieldCode: 'DUPLICATE' },
      'Each vehicle in a chunk must have a distinct id.',
    );
  }
});

export type TrajectoryChunk = z.infer<typeof TrajectoryChunkSchema>;
