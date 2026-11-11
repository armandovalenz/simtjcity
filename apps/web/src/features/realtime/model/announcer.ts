// Announcement scheduler (Requirement 10). Pure. Terminal statuses are spoken at once; every
// other message is spoken at most once per 5 s window, the latest pending message winning.
import type { RunStatus } from '@simtj/contracts';
import { isTerminalStatus } from './displayed-state';
import type { ConnectionState } from './live';

export const ANNOUNCE_WINDOW_MS = 5_000;
export const MILESTONES = [25, 50, 75] as const;
export type Milestone = (typeof MILESTONES)[number];

export type Announcement =
  | { kind: 'status'; status: RunStatus; terminal: boolean }
  | { kind: 'progress'; milestone: Milestone }
  | { kind: 'connection'; state: 'reconnecting' | 'offline' };

export interface AnnouncerState {
  windowEndsAtMs: number | null;
  pending: Announcement | null;
  milestonesSpoken: ReadonlySet<Milestone>;
  lastStatus: RunStatus | null;
  lastConnection: ConnectionState['kind'] | null;
}

export type AnnouncerInput =
  | {
      kind: 'state';
      status: RunStatus | null;
      progressPercent: number | null;
      connection: ConnectionState | null;
    }
  | { kind: 'tick' };

export interface AnnouncerStep {
  state: AnnouncerState;
  speak: readonly Announcement[];
  /** When to send a `tick` so a pending message is spoken; `null` when none is pending. */
  wakeAtMs: number | null;
}

export function initialAnnouncerState(): AnnouncerState {
  return {
    windowEndsAtMs: null,
    pending: null,
    milestonesSpoken: new Set(),
    lastStatus: null,
    lastConnection: null,
  };
}

const isTerminalAnnouncement = (a: Announcement): boolean => a.kind === 'status' && a.terminal;

export function announcerStep(s: AnnouncerState, i: AnnouncerInput, nowMs: number): AnnouncerStep {
  const speak: Announcement[] = [];
  let windowEndsAtMs = s.windowEndsAtMs;
  let pending = s.pending;

  // The window ends: speak what is pending and open a new window.
  if (windowEndsAtMs !== null && nowMs >= windowEndsAtMs) {
    if (pending !== null) {
      speak.push(pending);
      pending = null;
      windowEndsAtMs = nowMs + ANNOUNCE_WINDOW_MS;
    } else {
      windowEndsAtMs = null;
    }
  }

  let { lastStatus, lastConnection } = s;
  let milestonesSpoken = s.milestonesSpoken;

  if (i.kind === 'state') {
    const messages: Announcement[] = [];
    if (i.status !== null && i.status !== lastStatus) {
      messages.push({ kind: 'status', status: i.status, terminal: isTerminalStatus(i.status) });
    }
    lastStatus = i.status ?? lastStatus;

    const percent = i.progressPercent;
    if (i.status === 'RUNNING' && percent !== null) {
      const crossed = MILESTONES.filter((m) => percent >= m && !milestonesSpoken.has(m));
      const highest = crossed.at(-1);
      if (highest !== undefined) {
        milestonesSpoken = new Set([...milestonesSpoken, ...crossed]);
        messages.push({ kind: 'progress', milestone: highest });
      }
    }

    const kind = i.connection?.kind ?? null;
    if (kind !== null && kind !== lastConnection) {
      if (kind === 'reconnecting') messages.push({ kind: 'connection', state: 'reconnecting' });
      if (kind === 'offline') messages.push({ kind: 'connection', state: 'offline' });
    }
    lastConnection = kind ?? lastConnection;

    // A milestone is meaningless once the run has left RUNNING.
    if (pending?.kind === 'progress' && i.status !== 'RUNNING') pending = null;

    const terminal = messages.find(isTerminalAnnouncement);
    if (terminal !== undefined) {
      // 10.3: spoken at once; whatever else was pending or produced by this input is dropped.
      speak.push(terminal);
      pending = null;
    } else {
      for (const m of messages) {
        if (windowEndsAtMs === null) {
          speak.push(m);
          windowEndsAtMs = nowMs + ANNOUNCE_WINDOW_MS;
        } else {
          pending = m;
        }
      }
    }
  }

  return {
    state: { windowEndsAtMs, pending, milestonesSpoken, lastStatus, lastConnection },
    speak,
    wakeAtMs: pending !== null ? windowEndsAtMs : null,
  };
}
