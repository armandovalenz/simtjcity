// Pure derivation for the live badge. No I/O, no clock.
import type { MessageKey } from '../../shared/i18n/i18n';

export type BadgeKind = 'live' | 'ended' | 'failed' | 'cancelled' | 'notLive';

/** `isLive` wins; otherwise the run status decides. An unfinished run that is not live is "not live". */
export function badgeKind(isLive: boolean, status: string | null): BadgeKind {
  if (isLive) return 'live';
  if (status === 'SUCCEEDED') return 'ended';
  if (status === 'FAILED') return 'failed';
  if (status === 'CANCELLED') return 'cancelled';
  return 'notLive';
}

export const BADGE_KEY: Readonly<Record<BadgeKind, MessageKey>> = {
  live: 'projects.liveBadgeLive',
  ended: 'projects.liveBadgeEnded',
  failed: 'projects.liveBadgeFailed',
  cancelled: 'projects.liveBadgeCancelled',
  notLive: 'projects.liveBadgeNotLive',
};

/** Simulated seconds as hh:mm:ss. Negative or non-finite input is shown as 00:00:00. */
export function formatSimSeconds(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

/** Minimum gap between two screen-reader summaries. */
export const SUMMARY_INTERVAL_MS = 15_000;
