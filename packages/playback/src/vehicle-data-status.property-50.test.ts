import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  vehicleDataStatus,
  windowCoversTime,
  type VehicleDataStatusInput,
} from './vehicle-data-status.js';
const num = (min: number, max: number): fc.Arbitrary<number> =>
  fc.double({ min, max, noNaN: true, noDefaultInfinity: true });
const input: fc.Arbitrary<VehicleDataStatusInput> = fc
  .record({
    failed: fc.boolean(),
    timeSeconds: num(-10, 700),
    start: num(0, 600),
    span: num(0, 200),
    hasWindow: fc.boolean(),
    chunkCount: fc.integer({ min: 0, max: 8 }),
    indexes: fc.uniqueArray(fc.integer({ min: 1, max: 8 }), { maxLength: 4 }),
    requiredReady: fc.boolean(),
    vehicleCount: fc.integer({ min: 0, max: 50 }),
  })
  .map((r) => ({
    failed: r.failed,
    timeSeconds: r.timeSeconds,
    window: r.hasWindow
      ? {
          startSimTimeSeconds: r.start,
          endSimTimeSeconds: r.start + r.span,
          chunkIndexes: r.indexes,
        }
      : null,
    requiredReady: r.requiredReady,
    chunkCount: r.chunkCount,
    vehicleCount: r.vehicleCount,
  }));
describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 50: The vehicle data status never says ready or empty before the data is there
  it('Property 50: The vehicle data status never says ready or empty before the data is there (Validates: Requirements 29.1)', () => {
    fc.assert(
      fc.property(input, (i) => {
        const s = vehicleDataStatus(i);
        const covered = i.requiredReady && windowCoversTime(i.window, i.timeSeconds, i.chunkCount);
        // A failure always wins.
        expect(s === 'failed').toBe(i.failed);
        if (i.failed) return;
        // Never ready or empty unless the required chunks are decoded and the window covers t.
        if (!covered) expect(s).toBe('loading');
        else expect(s).toBe(i.vehicleCount > 0 ? 'ready' : 'empty');
        // Empty only when covered and the count is 0.
        expect(s === 'empty').toBe(covered && i.vehicleCount === 0);
        // A window that starts after t covers it only when it holds the first chunk.
        if (
          i.window !== null &&
          i.timeSeconds < i.window.startSimTimeSeconds &&
          !i.window.chunkIndexes.includes(1)
        ) {
          expect(s).toBe('loading');
        }
      }),
    );
  });
  it('covers a time past the window only with the last chunk, and before it only with the first', () => {
    const w = { startSimTimeSeconds: 10, endSimTimeSeconds: 100, chunkIndexes: [2, 3] };
    expect(windowCoversTime(w, 120, 3)).toBe(true);
    expect(windowCoversTime(w, 120, 4)).toBe(false);
    expect(windowCoversTime(w, 5, 3)).toBe(false);
    expect(windowCoversTime({ ...w, chunkIndexes: [1, 2] }, 5, 3)).toBe(true);
    expect(windowCoversTime(w, Number.NaN, 3)).toBe(false);
    expect(windowCoversTime(null, 0, 3)).toBe(false);
  });
  it('reads loading, ready, empty and failed for the plain cases', () => {
    const base: VehicleDataStatusInput = {
      failed: false,
      timeSeconds: 10,
      window: { startSimTimeSeconds: 0, endSimTimeSeconds: 60, chunkIndexes: [1] },
      requiredReady: true,
      chunkCount: 3,
      vehicleCount: 4,
    };
    expect(vehicleDataStatus(base)).toBe('ready');
    expect(vehicleDataStatus({ ...base, vehicleCount: 0 })).toBe('empty');
    expect(vehicleDataStatus({ ...base, requiredReady: false })).toBe('loading');
    expect(vehicleDataStatus({ ...base, window: null })).toBe('loading');
    expect(vehicleDataStatus({ ...base, timeSeconds: 200 })).toBe('loading');
    expect(vehicleDataStatus({ ...base, failed: true })).toBe('failed');
  });
});
