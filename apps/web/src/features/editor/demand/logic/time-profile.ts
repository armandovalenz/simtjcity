// Time_Profile helpers (Requirements 22.6, 22.7, 22.8). Pure: no React, no DOM, no network (ED-7).
import type { TimeProfile } from '@simtj/contracts';

/** 07:00 to 08:00 in four 15-minute slices, 20 %, 30 %, 30 %, 20 % (A-07). */
export const DEFAULT_TIME_PROFILE: TimeProfile = Object.freeze({
  timeWindow: Object.freeze({ startSeconds: 25_200, endSeconds: 28_800 }),
  sliceSeconds: 900,
  sliceShares: Object.freeze([0.2, 0.3, 0.3, 0.2]) as unknown as number[],
});

const SECONDS_PER_HOUR = 3600;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `HH:MM` of simulation time, no time zone (22.6). Hours wrap at 24 for display only. */
export function formatClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** `null` when the window is not a positive multiple of an hour (the trips cannot be stated). */
export function cellTripTotal(vehiclesPerHour: number, t: TimeProfile): number | null {
  const length = t.timeWindow.endSeconds - t.timeWindow.startSeconds;
  if (!Number.isInteger(length) || length <= 0 || length % SECONDS_PER_HOUR !== 0) return null;
  return vehiclesPerHour * (length / SECONDS_PER_HOUR);
}

export function sliceCount(t: TimeProfile): number | null {
  const length = t.timeWindow.endSeconds - t.timeWindow.startSeconds;
  if (!Number.isInteger(length) || length <= 0 || t.sliceSeconds <= 0) return null;
  if (length % t.sliceSeconds !== 0) return null;
  return length / t.sliceSeconds;
}

/** One label per slice for the share inputs (22.6); empty when the slices do not divide the window. */
export function sliceLabels(
  t: TimeProfile,
): ReadonlyArray<{ n: number; start: string; end: string }> {
  const count = sliceCount(t);
  if (count === null) return [];
  const out: Array<{ n: number; start: string; end: string }> = [];
  for (let i = 0; i < count; i += 1) {
    const start = t.timeWindow.startSeconds + i * t.sliceSeconds;
    out.push({ n: i + 1, start: formatClock(start), end: formatClock(start + t.sliceSeconds) });
  }
  return out;
}

/** Sum of the slice shares, rounded to 4 decimals for display (22.6). */
export function sharesTotal(t: TimeProfile): number {
  return Math.round(t.sliceShares.reduce((a, b) => a + b, 0) * 10_000) / 10_000;
}

export function timeProfileEquals(a: TimeProfile, b: TimeProfile): boolean {
  return (
    a.timeWindow.startSeconds === b.timeWindow.startSeconds &&
    a.timeWindow.endSeconds === b.timeWindow.endSeconds &&
    a.sliceSeconds === b.sliceSeconds &&
    a.sliceShares.length === b.sliceShares.length &&
    a.sliceShares.every((s, i) => s === b.sliceShares[i])
  );
}
