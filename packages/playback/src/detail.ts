// Detail model (Requirements 6.5, 6.6). Reduces the number of vehicles drawn when
// the measured frame rate is low and restores it when the rate is high. There is
// no lower-detail mesh (PB-7): only the count changes.
import { FPS_FALLBACK_THRESHOLD, FPS_WINDOW_SECONDS } from './constants.js';

/** The frame rate above which a full window lets the count grow back. */
const RECOVERY_FPS = 40;
/** Threshold plus a 20% margin, so the new count is not right at the edge. */
const TARGET_FPS = 24;
/** Smallest count a reduction goes down to (when that many vehicles exist). */
const MIN_REDUCED_COUNT = 25;

/**
 * Frames per second over the last `FPS_WINDOW_SECONDS` of `frameTimesMs`, or `undefined`
 * when the window holds fewer than two frames.
 */
export function fpsOverWindow(frameTimesMs: readonly number[]): number | undefined {
  const latest = frameTimesMs[frameTimesMs.length - 1];
  if (latest === undefined) return undefined;
  const windowStart = latest - FPS_WINDOW_SECONDS * 1000;
  const inWindow = frameTimesMs.filter((t) => t >= windowStart);
  const first = inWindow[0];
  if (first === undefined || inWindow.length < 2 || latest <= first) return undefined;
  return ((inWindow.length - 1) * 1000) / (latest - first);
}

export function decideVisibleCount(i: {
  frameTimesMs: readonly number[];
  shown: number;
  total: number;
}): number {
  const total = Math.max(0, Math.floor(i.total));
  const clamp = (n: number): number => Math.min(total, Math.max(0, n));
  const shown = clamp(Math.floor(i.shown));
  const times = i.frameTimesMs;
  const fps = fpsOverWindow(times);
  if (fps === undefined) return shown;
  if (fps < FPS_FALLBACK_THRESHOLD) {
    return clamp(
      Math.max(Math.min(total, MIN_REDUCED_COUNT), Math.floor((shown * fps) / TARGET_FPS)),
    );
  }
  const windowStart = (times[times.length - 1] as number) - FPS_WINDOW_SECONDS * 1000;
  const fullWindow = (times[0] as number) <= windowStart;
  if (fps >= RECOVERY_FPS && fullWindow) return clamp(Math.ceil(shown * 1.25));
  return shown;
}

/** 32-bit FNV-1a over the UTF-16 code units of `s`. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let k = 0; k < s.length; k += 1) {
    h ^= s.charCodeAt(k);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The `n` ids with the smallest hash: a subset that is stable from frame to frame. */
export function selectShownVehicles(vehicleIds: readonly string[], n: number): ReadonlySet<string> {
  const unique = [...new Set(vehicleIds)];
  const count = Math.min(unique.length, Math.max(0, Math.floor(n)));
  return new Set(
    unique
      .map((id) => ({ id, hash: fnv1a(id) }))
      .sort((a, b) => a.hash - b.hash || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, count)
      .map((e) => e.id),
  );
}
