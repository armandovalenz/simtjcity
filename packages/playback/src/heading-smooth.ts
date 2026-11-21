// Smoothed visual heading (Requirement 21.21, P1). The circular mean of the Interpolator
// headings over the preceding window of simulation time, so a corner turn is spread over
// the window instead of stepping. Visual only: it changes no position, no decoded
// `headingDeg` and no Scene_Summary value, and it keeps no state, so it depends only on
// the track window and the time.
import { normalizeHeading, type DecodedTrack } from './decoder.js';
import { interpolateHeading } from './interpolator.js';
import type { TrackWindow } from './track-window.js';

/**
 * Circular mean of `headingsDeg` (given oldest first) by unit vectors, in [0, 360). A
 * constant list returns that heading, and a zero-length resultant (opposing headings)
 * returns the newest heading.
 */
export function smoothHeading(headingsDeg: readonly number[]): number {
  const newest = headingsDeg[headingsDeg.length - 1];
  if (newest === undefined) return 0;
  if (headingsDeg.every((h) => h === newest)) return normalizeHeading(newest);
  let sin = 0;
  let cos = 0;
  for (const h of headingsDeg) {
    const rad = (h * Math.PI) / 180;
    sin += Math.sin(rad);
    cos += Math.cos(rad);
  }
  if (Math.hypot(sin, cos) < 1e-9) return normalizeHeading(newest);
  return normalizeHeading((Math.atan2(sin, cos) * 180) / Math.PI);
}

/** Heading of `track` at `t`, or `undefined` when `t` is outside its first and last frame. */
function headingAt(track: DecodedTrack, t: number): number | undefined {
  const times = track.times;
  const n = times.length;
  if (n === 0 || t < (times[0] as number) || t > (times[n - 1] as number)) return undefined;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if ((times[mid] as number) <= t) lo = mid;
    else hi = mid - 1;
  }
  const t0 = times[lo] as number;
  if (t0 === t || lo === n - 1) return track.headingDeg[lo];
  const t1 = times[lo + 1] as number;
  return interpolateHeading(
    track.headingDeg[lo] as number,
    track.headingDeg[lo + 1] as number,
    (t - t0) / (t1 - t0),
  );
}

/** Smoothed heading of one decoded track; `undefined` when the vehicle is absent at `t`. */
export function sampleSmoothedHeadingOfTrack(
  track: DecodedTrack,
  t: number,
  windowSeconds: number,
  samples: number,
): number | undefined {
  const current = headingAt(track, t);
  if (current === undefined) return undefined;
  const count = Math.max(1, Math.floor(samples));
  const first = track.times[0] as number;
  const headings: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const offset = count === 1 ? 0 : windowSeconds * ((count - 1 - i) / (count - 1));
    // Times before the vehicle's first frame are clamped to it.
    headings.push(headingAt(track, Math.max(first, t - offset)) ?? current);
  }
  return smoothHeading(headings);
}

/**
 * Smoothed heading of `vehicleId` at `t`, from `samples` evenly spaced Interpolator
 * headings in `[t - windowSeconds, t]` (default call: 4 samples over 0.6 s).
 */
export function sampleSmoothedHeading(
  w: TrackWindow,
  vehicleId: string,
  t: number,
  windowSeconds: number,
  samples: number,
): number | undefined {
  const track = w.tracks.find((candidate) => candidate.vehicleId === vehicleId);
  return track === undefined || Number.isNaN(t)
    ? undefined
    : sampleSmoothedHeadingOfTrack(track, t, windowSeconds, samples);
}
