// Time_Profile helpers (2d-editor Requirement 22.6 to 22.8, D-14). Pure.
import type { TimeProfile } from '@simtj/contracts';

/** Morning peak 07:00 to 08:00 in four 15-minute slices (A-07, D-14). */
export const DEFAULT_TIME_PROFILE: TimeProfile = Object.freeze({
  timeWindow: Object.freeze({ startSeconds: 25_200, endSeconds: 28_800 }),
  sliceSeconds: 900,
  sliceShares: Object.freeze([0.2, 0.3, 0.3, 0.2]) as unknown as number[],
});

/** Length of the window in hours (not rounded). */
export function windowHours(t: TimeProfile): number {
  return (t.timeWindow.endSeconds - t.timeWindow.startSeconds) / 3600;
}

export function sharesTotal(t: TimeProfile): number {
  return t.sliceShares.reduce((a, b) => a + b, 0);
}

/** Trips of one cell over the window; null when the window is not a whole number of hours (22.18). */
export function cellTripTotal(vehiclesPerHour: number, t: TimeProfile): number | null {
  const seconds = t.timeWindow.endSeconds - t.timeWindow.startSeconds;
  if (seconds <= 0 || seconds % 3600 !== 0) return null;
  return vehiclesPerHour * (seconds / 3600);
}

const two = (n: number): string => String(n).padStart(2, '0');
/** `HH:MM` of simulation time, no time zone (22.8). */
export function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
}

export function sliceLabels(
  t: TimeProfile,
): ReadonlyArray<{ n: number; start: string; end: string }> {
  return t.sliceShares.map((_, i) => ({
    n: i + 1,
    start: clock(t.timeWindow.startSeconds + i * t.sliceSeconds),
    end: clock(
      Math.min(t.timeWindow.endSeconds, t.timeWindow.startSeconds + (i + 1) * t.sliceSeconds),
    ),
  }));
}

/** Shares for `count` equal slices, rounded to 4 decimals with the last absorbing the remainder. */
export function equalShares(count: number): number[] {
  if (count <= 0) return [];
  const each = Math.floor(10_000 / count) / 10_000;
  const shares = Array.from({ length: count }, () => each);
  shares[count - 1] = Math.round((1 - each * (count - 1)) * 10_000) / 10_000;
  return shares;
}
