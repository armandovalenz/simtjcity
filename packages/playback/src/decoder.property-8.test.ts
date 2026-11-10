import { trajectoryChunkArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeChunk, encodeDecodedChunk } from './decoder.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 8: Decoding preserves every vehicle and frame value
  it('Property 8: Decoding preserves every vehicle and frame value (Validates: Requirements 8.10)', () => {
    fc.assert(
      fc.property(trajectoryChunkArbitrary, (input) => {
        const result = decodeChunk(input, input.runId);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        // Values are preserved: re-encoding yields the input, vehicle order and all.
        expect(encodeDecodedChunk(result.chunk, input.schemaVersion)).toEqual(input);
        expect(result.chunk.tracks.map((t) => t.vehicleId)).toEqual(
          input.vehicles.map((v) => v.vehicleId),
        );
        expect(result.chunk.frameCount).toBe(
          input.vehicles.reduce((n, v) => n + v.frames.length, 0),
        );
      }),
    );
  });
});
