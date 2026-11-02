// Property 21 (design "Correctness Properties"; Requirements 12.3, 12.4): for any
// valid `TrajectoryChunk`, one injected time defect makes `parseContract` fail at
// the defect's path. The defects are: start >= end; one frame time outside
// [start, end]; and one vehicle's frame times made non-strictly-increasing (by
// duplicating a time). The generator draws a valid chunk with at least one
// vehicle that has at least two frames, so every defect has somewhere to land.
//
// Validates: Requirements 12.3, 12.4

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';

type Frame = [number, number, number, number, number];
interface Vehicle {
  vehicleId: string;
  vehicleType: string;
  frames: Frame[];
}
interface Chunk {
  schemaVersion: string;
  runId: string;
  chunkIndex: number;
  startSimTimeSeconds: number;
  endSimTimeSeconds: number;
  sampleIntervalSeconds: number;
  vehicles: Vehicle[];
}

/** A valid chunk whose first vehicle has >= 2 strictly-increasing frames in-window. */
const chunkArbitrary: fc.Arbitrary<Chunk> = fc
  .tuple(
    fc.integer({ min: 0, max: 40_000 }),
    fc.integer({ min: 5, max: 600 }),
    fc.integer({ min: 2, max: 6 }),
  )
  .map(([start, span, frameCount]) => {
    const end = start + span;
    const frames: Frame[] = Array.from({ length: frameCount }, (_v, f) => {
      const time = start + Math.round(((f + 1) / (frameCount + 1)) * span * 100) / 100;
      return [time, -117.0, 32.5, 10, 90];
    });
    return {
      schemaVersion: '1.0.0',
      runId: 'run-zonario01',
      chunkIndex: 1,
      startSimTimeSeconds: start,
      endSimTimeSeconds: end,
      sampleIntervalSeconds: 1,
      vehicles: [{ vehicleId: 'veh-1', vehicleType: 'passenger', frames }],
    };
  })
  // Keep only chunks whose frame times strictly increase and stay inside the window.
  .filter((chunk) => {
    const times = chunk.vehicles[0]?.frames.map((fr) => fr[0]) ?? [];
    const increasing = times.every((t, i) => i === 0 || t > (times[i - 1] ?? -1));
    const inWindow = times.every((t) => t > chunk.startSimTimeSeconds && t < chunk.endSimTimeSeconds);
    return increasing && inWindow;
  });

function clone(chunk: Chunk): Chunk {
  return JSON.parse(JSON.stringify(chunk)) as Chunk;
}

/** The first vehicle of a cloned chunk; the arbitrary guarantees it exists. */
function firstVehicle(chunk: Chunk): Vehicle {
  const vehicle = chunk.vehicles[0];
  if (vehicle === undefined) throw new Error('chunk has no vehicle');
  return vehicle;
}

function frameTimeAt(vehicle: Vehicle, index: number): number {
  const frame = vehicle.frames[index];
  if (frame === undefined) throw new Error('missing frame');
  return frame[0];
}

function setFrameTime(vehicle: Vehicle, index: number, time: number): void {
  const frame = vehicle.frames[index];
  if (frame === undefined) throw new Error('missing frame');
  frame[0] = time;
}

function failurePaths(doc: unknown): string[] {
  const result = parseContract('TrajectoryChunk', doc);
  expect(result.ok).toBe(false);
  if (result.ok) return [];
  return [...new Set(result.issues.fieldErrors.map((fe) => fe.path))];
}

describe('Feature: data-contracts', () => {
  it('Property 21: Trajectory time defects are rejected (Validates: Requirements 12.3, 12.4)', () => {
    fc.assert(
      fc.property(chunkArbitrary, (valid) => {
        expect(parseContract('TrajectoryChunk', valid).ok).toBe(true);

        // Defect 1 (12.3): start >= end, reported at /endSimTimeSeconds. The single
        // frame is placed at start so the in-range check cannot add a second defect.
        const d1 = clone(valid);
        d1.endSimTimeSeconds = d1.startSimTimeSeconds;
        firstVehicle(d1).frames = [[d1.startSimTimeSeconds, -117, 32.5, 10, 90]];
        expect(failurePaths(d1)).toEqual(['/endSimTimeSeconds']);

        // Defect 2 (12.3): move the last frame's time past end.
        const d2 = clone(valid);
        const v2 = firstVehicle(d2);
        const lastIndex = v2.frames.length - 1;
        setFrameTime(v2, lastIndex, d2.endSimTimeSeconds + 10);
        expect(failurePaths(d2)).toEqual([`/vehicles/0/frames/${String(lastIndex)}/0`]);

        // Defect 3 (12.4): duplicate the first frame's time at index 1, so the
        // times are no longer strictly increasing.
        const d3 = clone(valid);
        const v3 = firstVehicle(d3);
        setFrameTime(v3, 1, frameTimeAt(v3, 0));
        expect(failurePaths(d3)).toEqual(['/vehicles/0/frames/1/0']);
      }),
    );
  });
});
