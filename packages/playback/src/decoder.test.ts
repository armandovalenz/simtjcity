import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { decodeChunk, normalizeHeading } from './decoder.js';

const RUN = 'run-abc123';

function chunk(
  overrides: Record<string, unknown> = {},
  frames?: unknown[],
): Record<string, unknown> {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.TrajectoryChunk,
    runId: RUN,
    chunkIndex: 1,
    startSimTimeSeconds: 0,
    endSimTimeSeconds: 10,
    sampleIntervalSeconds: 1,
    vehicles: [
      {
        vehicleId: 'veh0',
        vehicleType: 'passenger',
        frames: frames ?? [
          [0, -117.0, 32.5, 4, 90],
          [1, -116.999, 32.5, 5, 95],
        ],
      },
    ],
    ...overrides,
  };
}

describe('decodeChunk', () => {
  it('decodes a contract-valid chunk into columns (3.6)', () => {
    const r = decodeChunk(chunk(), RUN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.chunk.frameCount).toBe(2);
    const t = r.chunk.tracks[0];
    expect(t?.vehicleId).toBe('veh0');
    expect(Array.from(t?.times ?? [])).toEqual([0, 1]);
    expect(Array.from(t?.lon ?? [])).toEqual([-117.0, -116.999]);
    expect(Array.from(t?.speedMps ?? [])).toEqual([4, 5]);
    expect(Array.from(t?.headingDeg ?? [])).toEqual([90, 95]);
    expect(r.unknownVehicleTypes.size).toBe(0);
  });

  it('rejects vehicleType "Car" with reason CONTRACT (8.6)', () => {
    const r = decodeChunk(
      chunk({
        vehicles: [{ vehicleId: 'v', vehicleType: 'Car', frames: [[0, -117, 32.5, 1, 0]] }],
      }),
      RUN,
    );
    expect(r).toMatchObject({ ok: false, category: 'PLAYBACK_CHUNK_INVALID', reason: 'CONTRACT' });
  });

  it('rejects a chunk for another run with RUN_MISMATCH (8.7)', () => {
    expect(decodeChunk(chunk(), 'run-other')).toMatchObject({
      ok: false,
      category: 'PLAYBACK_CHUNK_INVALID',
      reason: 'RUN_MISMATCH',
    });
  });

  it('normalizes headings -90 to 270 and 720 to 0 (3.6)', () => {
    const r = decodeChunk(
      chunk({}, [
        [0, -117, 32.5, 1, -90],
        [1, -117, 32.5, 1, 720],
      ]),
      RUN,
    );
    expect(r.ok && Array.from(r.chunk.tracks[0]?.headingDeg ?? [])).toEqual([270, 0]);
    expect(normalizeHeading(-0)).toBe(0);
    expect(Object.is(normalizeHeading(-360), 0)).toBe(true);
  });

  it('rejects a NaN heading with CONTRACT', () => {
    const r = decodeChunk(chunk({}, [[0, -117, 32.5, 1, Number.NaN]]), RUN);
    expect(r).toMatchObject({ ok: false, reason: 'CONTRACT' });
  });

  it('decodes an unknown vehicleType "rickshaw" and counts it (2.10)', () => {
    const r = decodeChunk(
      chunk({
        vehicles: [{ vehicleId: 'v', vehicleType: 'rickshaw', frames: [[0, -117, 32.5, 1, 0]] }],
      }),
      RUN,
    );
    expect(r.ok && Object.fromEntries(r.unknownVehicleTypes)).toEqual({ rickshaw: 1 });
  });

  it('rejects a non-object payload and a missing field', () => {
    expect(decodeChunk(null, RUN)).toMatchObject({ ok: false, reason: 'CONTRACT' });
    const withoutVehicles = Object.fromEntries(
      Object.entries(chunk()).filter(([key]) => key !== 'vehicles'),
    );
    expect(decodeChunk(withoutVehicles, RUN)).toMatchObject({ ok: false, reason: 'CONTRACT' });
  });
});
