import { describe, expect, it } from 'vitest';
import { createSimulationClock } from './clock.js';
import type { DecodedTrack } from './decoder.js';
import { sampleSmoothedHeading, smoothHeading } from './heading-smooth.js';
import type { TrackWindow } from './track-window.js';

const track = (headings: number[], interval = 0.2): DecodedTrack => ({
  vehicleId: 'veh1',
  vehicleType: 'passenger',
  times: Float64Array.from(headings, (_, i) => i * interval),
  lon: Float64Array.from(headings, () => -117.02),
  lat: Float64Array.from(headings, () => 32.52),
  speedMps: Float64Array.from(headings, () => 5),
  headingDeg: Float64Array.from(headings),
});
const windowOf = (t: DecodedTrack): TrackWindow => ({
  tracks: [t],
  startSimTimeSeconds: 0,
  endSimTimeSeconds: 100,
  chunkIndexes: [1],
});

describe('smoothHeading', () => {
  it('averages 350 and 10 to 0, not 180', () => {
    const h = smoothHeading([350, 10]);
    expect(Math.min(h, 360 - h)).toBeLessThan(1e-9);
  });
  it('returns a constant window unchanged', () => {
    expect(smoothHeading([123.4, 123.4, 123.4])).toBe(123.4);
  });
  it('falls back to the newest heading for opposing headings', () => {
    expect(smoothHeading([0, 180])).toBe(180);
  });
});

describe('sampleSmoothedHeading', () => {
  // North until 1.0 s, east from 1.4 s: a 90 degree corner between frames 5 and 7.
  const t = track([0, 0, 0, 0, 0, 0, 90, 90, 90, 90, 90, 90]);
  const w = windowOf(t);

  it('spreads a 90 degree corner over the window', () => {
    const through = [1.0, 1.2, 1.4, 1.6].map((time) =>
      sampleSmoothedHeading(w, 'veh1', time, 0.6, 4),
    );
    const mid = through[1] as number;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(90);
  });
  it('returns the raw heading for a constant window', () => {
    expect(sampleSmoothedHeading(w, 'veh1', 0.6, 0.6, 4)).toBe(0);
    expect(sampleSmoothedHeading(w, 'veh1', 2.0, 0.6, 4)).toBe(90);
  });
  it('gives the same value on a repeat call and after a fresh clock seek', () => {
    const a = sampleSmoothedHeading(w, 'veh1', 1.3, 0.6, 4);
    const clock = createSimulationClock({ durationSeconds: 10 });
    clock.seek(1.3);
    expect(sampleSmoothedHeading(w, 'veh1', clock.snapshot().timeSeconds, 0.6, 4)).toBe(a);
    expect(sampleSmoothedHeading(w, 'veh1', 1.3, 0.6, 4)).toBe(a);
  });
  it('is undefined for an absent vehicle or time', () => {
    expect(sampleSmoothedHeading(w, 'nope', 1, 0.6, 4)).toBeUndefined();
    expect(sampleSmoothedHeading(w, 'veh1', 50, 0.6, 4)).toBeUndefined();
  });
  it('leaves the decoded heading untouched', () => {
    sampleSmoothedHeading(w, 'veh1', 1.3, 0.6, 4);
    expect(Array.from(t.headingDeg).slice(5, 8)).toEqual([0, 90, 90]);
  });
});
