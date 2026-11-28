// Interpolator (Requirements 4.7, 4.8, 4.10, 4.12). Position is linear between
// the bracketing frames, heading follows the shorter arc, and a time that equals a
// frame time reproduces that frame exactly. Frames further apart than the track's
// maxGapSeconds are not bridged (Requirement 4.13). A pure function of the track window
// and the simulation time.
import { normalizeHeading, type DecodedTrack } from './decoder.js';
import type { TrackGuard } from './road-guard.js';
import type { TrackWindow } from './track-window.js';

export interface VehicleState {
  vehicleId: string;
  vehicleType: string;
  lon: number;
  lat: number;
  headingDeg: number;
  /** Index of the source track in `TrackWindow.tracks`. */
  trackIndex: number;
}

/** Shorter-arc heading interpolation; exactly opposite headings go clockwise. Result in [0, 360). */
export function interpolateHeading(h0: number, h1: number, f: number): number {
  let delta = ((((h1 - h0 + 540) % 360) + 360) % 360) - 180;
  // Compass headings grow clockwise, so exactly opposite headings turn clockwise (+180).
  if (delta === -180) delta = 180;
  return normalizeHeading(h0 + f * delta);
}

function lerpWithin(a: number, b: number, f: number): number {
  const v = a + f * (b - a);
  // Rounding must never push a result outside the bracketing frame values (4.10).
  return Math.min(Math.max(a, b), Math.max(Math.min(a, b), v));
}

/** Outcome of `evaluate`: not active, drawn, or hidden by the Road_Guard (Requirement 30). */
const INACTIVE = 0;
const DRAWN = 1;
const GUARD_HIDDEN = 2;

/**
 * Fills `out` for track `track` at time `t`, given `i`, the largest index with
 * `times[i] <= t` (or -1). Returns `DRAWN` and fills `out`, `INACTIVE` when the track is not
 * active at `t`, or `GUARD_HIDDEN` when it is active but the Road_Guard hides it. Without a
 * `guard` the result is never `GUARD_HIDDEN`.
 */
function evaluate(
  track: DecodedTrack,
  i: number,
  t: number,
  trackIndex: number,
  out: VehicleState,
  guard: TrackGuard | undefined,
): number {
  const n = track.times.length;
  if (i < 0 || n === 0) return INACTIVE;
  const t0 = track.times[i] as number;
  if (t0 === t) {
    // A frame whose own point is off-road is hidden even at its exact time (30.5).
    if (guard !== undefined && guard.pointOk[i] === 0) return GUARD_HIDDEN;
    out.vehicleId = track.vehicleId;
    out.vehicleType = track.vehicleType;
    out.trackIndex = trackIndex;
    out.lon = track.lon[i] as number;
    out.lat = track.lat[i] as number;
    out.headingDeg = track.headingDeg[i] as number;
    return DRAWN;
  }
  if (i >= n - 1) return INACTIVE; // after the last frame (4.8)
  const t1 = track.times[i + 1] as number;
  // Gap guard (4.13): SUMO omitted the vehicle for several steps (teleport, removal,
  // parking). Do not glide it across the gap; it is inactive strictly inside it.
  if (track.maxGapSeconds !== undefined && t1 - t0 > track.maxGapSeconds) return INACTIVE;
  // Road_Guard (16): hide only this stretch, not the rest of the trip.
  if (guard !== undefined && guard.segmentOk[i] === 0) return GUARD_HIDDEN;
  out.vehicleId = track.vehicleId;
  out.vehicleType = track.vehicleType;
  out.trackIndex = trackIndex;
  const f = (t - t0) / (t1 - t0);
  out.lon = lerpWithin(track.lon[i] as number, track.lon[i + 1] as number, f);
  out.lat = lerpWithin(track.lat[i] as number, track.lat[i + 1] as number, f);
  out.headingDeg = interpolateHeading(
    track.headingDeg[i] as number,
    track.headingDeg[i + 1] as number,
    f,
  );
  return DRAWN;
}

function newState(): VehicleState {
  return { vehicleId: '', vehicleType: '', lon: 0, lat: 0, headingDeg: 0, trackIndex: 0 };
}

/** Largest index with `times[i] <= t`, or -1. */
function bracketIndex(times: Float64Array, t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if ((times[mid] as number) <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

export interface InterpolationResult {
  readonly vehicles: VehicleState[];
  /** Vehicles active at `t` that the Road_Guard hid (off-road or implausible stretch). */
  readonly hiddenByRoadGuard: number;
}

/** Reference implementation with the hidden count: stateless, binary search per track. */
export function interpolateAtDetailed(w: TrackWindow, t: number): InterpolationResult {
  const vehicles: VehicleState[] = [];
  let hidden = 0;
  if (Number.isNaN(t)) return { vehicles, hiddenByRoadGuard: 0 };
  w.tracks.forEach((track, trackIndex) => {
    const state = newState();
    const r = evaluate(
      track,
      bracketIndex(track.times, t),
      t,
      trackIndex,
      state,
      w.guards?.[trackIndex],
    );
    if (r === DRAWN) vehicles.push(state);
    else if (r === GUARD_HIDDEN) hidden += 1;
  });
  return { vehicles, hiddenByRoadGuard: hidden };
}

/** Reference implementation: stateless, binary search per track. */
export function interpolateAt(w: TrackWindow, t: number): VehicleState[] {
  return interpolateAtDetailed(w, t).vehicles;
}

export interface Interpolator {
  /** Writes the active vehicles into `out` (reusing its objects) and returns the count. */
  sample(t: number, out: VehicleState[]): number;
  /** Vehicles the Road_Guard hid in the last `sample` call (0 for an unguarded window). */
  hiddenByRoadGuard(): number;
}

/** Cursor-cached sampler: O(1) per vehicle during normal playback; results equal `interpolateAt`. */
export function createInterpolator(w: TrackWindow): Interpolator {
  const cursors = new Int32Array(w.tracks.length);
  let hidden = 0;
  return {
    sample(t, out) {
      hidden = 0;
      if (Number.isNaN(t)) return 0;
      let count = 0;
      for (let k = 0; k < w.tracks.length; k += 1) {
        const track = w.tracks[k] as DecodedTrack;
        const times = track.times;
        const n = times.length;
        if (n === 0) continue;
        let c = Math.min(cursors[k] as number, n - 1);
        while (c > 0 && (times[c] as number) > t) c -= 1;
        while (c < n - 1 && (times[c + 1] as number) <= t) c += 1;
        cursors[k] = c;
        const i = (times[c] as number) <= t ? c : -1;
        let slot = out[count];
        if (slot === undefined) {
          slot = newState();
          out[count] = slot;
        }
        const r = evaluate(track, i, t, k, slot, w.guards?.[k]);
        if (r === DRAWN) count += 1;
        else if (r === GUARD_HIDDEN) hidden += 1;
      }
      return count;
    },
    hiddenByRoadGuard: () => hidden,
  };
}
