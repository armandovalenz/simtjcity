import { describe, expect, it } from 'vitest';
import type { DecodedChunk, DecodedTrack } from './decoder.js';
import { createInterpolator, interpolateAt, interpolateHeading } from './interpolator.js';
import { buildTrackWindow } from './track-window.js';

function track(id: string, times: number[], lon: number[], heading: number[]): DecodedTrack {
  return {
    vehicleId: id,
    vehicleType: 'passenger',
    times: Float64Array.from(times),
    lon: Float64Array.from(lon),
    lat: Float64Array.from(lon.map(() => 32.5)),
    speedMps: Float64Array.from(times.map(() => 1)),
    headingDeg: Float64Array.from(heading),
  };
}
function chunk(index: number, start: number, end: number, tracks: DecodedTrack[]): DecodedChunk {
  return {
    runId: 'run-a',
    chunkIndex: index,
    startSimTimeSeconds: start,
    endSimTimeSeconds: end,
    sampleIntervalSeconds: 1,
    frameCount: tracks.reduce((n, t) => n + t.times.length, 0),
    tracks,
  };
}

describe('Interpolator', () => {
  const w = buildTrackWindow([chunk(1, 0, 10, [track('a', [0, 10], [-117, -116.9], [350, 10])])]);

  it('interpolates linearly and along the shorter heading arc (4.7)', () => {
    const [s] = interpolateAt(w, 5);
    expect(s?.lon).toBeCloseTo(-116.95, 12);
    expect(s?.headingDeg).toBe(0);
  });

  it('reproduces a frame exactly at its time (4.12)', () => {
    expect(interpolateAt(w, 10)[0]).toMatchObject({ lon: -116.9, headingDeg: 10 });
  });

  it('omits a vehicle outside its first and last frame (4.8)', () => {
    expect(interpolateAt(w, 10.5)).toEqual([]);
    expect(interpolateAt(w, -1)).toEqual([]);
    expect(interpolateAt(w, Number.NaN)).toEqual([]);
  });

  it('keeps a vehicle that crosses a chunk boundary (4.8)', () => {
    const merged = buildTrackWindow([
      chunk(2, 10, 20, [track('a', [10, 15], [-116.9, -116.8], [0, 0])]),
      chunk(1, 0, 10, [track('a', [0, 5], [-117, -116.95], [0, 0])]),
    ]);
    expect(merged.chunkIndexes).toEqual([1, 2]);
    expect(merged.tracks).toHaveLength(1);
    expect(interpolateAt(merged, 7.5)[0]?.lon).toBeCloseTo(-116.925, 12);
  });

  it('builds from the contiguous run only', () => {
    const win = buildTrackWindow([
      chunk(1, 0, 10, [track('a', [0], [-117], [0])]),
      chunk(5, 40, 50, [track('b', [40], [-117], [0])]),
      chunk(6, 50, 60, [track('b', [50], [-117], [0])]),
    ]);
    expect(win.chunkIndexes).toEqual([5, 6]);
  });

  it('sends exactly opposite headings clockwise', () => {
    expect(interpolateHeading(0, 180, 0.5)).toBe(90);
    expect(interpolateHeading(90, 270, 0.5)).toBe(180);
  });

  it('the cursor interpolator reuses the output buffer and matches the reference', () => {
    const it = createInterpolator(w);
    const out: Parameters<typeof it.sample>[1] = [];
    expect(it.sample(5, out)).toBe(1);
    expect(out[0]).toEqual(interpolateAt(w, 5)[0]);
    expect(it.sample(11, out)).toBe(0);
    expect(it.sample(2, out)).toBe(1);
    expect(out[0]).toEqual(interpolateAt(w, 2)[0]);
  });
});

describe('Interpolator gap guard (4.14)', () => {
  // Interval 1 s, so maxGapSeconds = 1.5. Frames at 0, 1, 2 (contiguous), then 8 (a 6 s gap), 9.
  const guarded: DecodedTrack = {
    ...track('a', [0, 1, 2, 8, 9], [-117, -116.999, -116.998, -116.99, -116.989], [0, 0, 0, 0, 0]),
    maxGapSeconds: 1.5,
  };
  const gw = buildTrackWindow([chunk(1, 0, 9, [guarded])]);

  it('draws the vehicle across contiguous frames', () => {
    expect(interpolateAt(gw, 0.5)[0]?.lon).toBeCloseTo(-116.9995, 12);
  });

  it('omits the vehicle strictly inside a gap, in both implementations', () => {
    for (const t of [2.001, 5, 7.999]) {
      expect(interpolateAt(gw, t)).toEqual([]);
      expect(createInterpolator(gw).sample(t, [])).toBe(0);
    }
  });

  it('still draws the frames on either side of the gap exactly', () => {
    expect(interpolateAt(gw, 2)[0]?.lon).toBe(-116.998);
    expect(interpolateAt(gw, 8)[0]?.lon).toBe(-116.99);
    expect(interpolateAt(gw, 8.5)).toHaveLength(1);
  });

  it('does not guard a hand-built track that carries no maxGapSeconds', () => {
    expect(interpolateAt(w2(), 5)).toHaveLength(1);
  });
});

function w2() {
  return buildTrackWindow([chunk(1, 0, 10, [track('a', [0, 10], [-117, -116.9], [0, 0])])]);
}
