// HH:MM and minute inputs of the Time_Profile (Requirement 22.6). Pure: no React, no DOM (ED-7).
import type { TimeProfile } from '@simtj/contracts';
import { formatClock } from './time-profile';

export { formatClock };

/** `HH:MM` (00:00 to 24:00) to seconds of simulation time, or `null` for anything else. */
export function parseClock(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes > 0)) return null;
  return hours * 3600 + minutes * 60;
}

/** A whole number of minutes from 1 to 1440, or `null`. */
export function parseMinutes(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 1440 ? n : null;
}

/** Equal shares for `count` slices, rounded to 4 decimals with the remainder on the last slice. */
export function equalShares(count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(10_000 / count) / 10_000;
  const shares = Array.from({ length: count }, () => base);
  shares[count - 1] = Math.round((1 - base * (count - 1)) * 10_000) / 10_000;
  return shares;
}

/**
 * A new window or slice length keeps the shares when the slice count is unchanged and otherwise
 * starts from equal shares, so the profile stays one the user can read and correct.
 */
export function withTiming(
  t: TimeProfile,
  next: { startSeconds?: number; endSeconds?: number; sliceSeconds?: number },
): TimeProfile {
  const startSeconds = next.startSeconds ?? t.timeWindow.startSeconds;
  const endSeconds = next.endSeconds ?? t.timeWindow.endSeconds;
  const sliceSeconds = next.sliceSeconds ?? t.sliceSeconds;
  const length = endSeconds - startSeconds;
  const count = length > 0 && length % sliceSeconds === 0 ? length / sliceSeconds : null;
  const sliceShares =
    count === null || count === t.sliceShares.length || count > 96
      ? [...t.sliceShares]
      : equalShares(count);
  return { timeWindow: { startSeconds, endSeconds }, sliceSeconds, sliceShares };
}
