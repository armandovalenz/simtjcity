// Liveness (Requirement 9). `LIVE` is claimed only while connected, the run is not terminal and an
// authorized event was applied inside the stale window. Time is the caller's monotonic clock,
// never `occurredAt`. The client never sets `REPLAY` (9.5).
import type { RunStatus } from '@simtj/contracts';
import { isTerminalStatus } from './displayed-state';

export const LIVE_STALE_WINDOW_MS = 30_000;

export type ConnectionState =
  { kind: 'connected' } | { kind: 'reconnecting'; attempt: number } | { kind: 'offline' };

export interface LiveInputs {
  /** `null` before the first connect. */
  connection: ConnectionState | null;
  status: RunStatus | null;
  lastEventAt: number | null;
  /** Monotonic ms at which the current connection became usable; the stale clock before any event. */
  connectedAt?: number | null;
}

export interface DerivedLive {
  live: boolean;
  stale: boolean;
  nextChangeAtMs: number | null;
}

export function deriveLive(i: LiveInputs, nowMs: number): DerivedLive {
  const open =
    i.connection !== null &&
    i.connection.kind === 'connected' &&
    i.status !== null &&
    !isTerminalStatus(i.status);
  if (!open) return { live: false, stale: false, nextChangeAtMs: null };
  const lastEventAt = i.lastEventAt;
  if (lastEventAt !== null && nowMs - lastEventAt < LIVE_STALE_WINDOW_MS) {
    return { live: true, stale: false, nextChangeAtMs: lastEventAt + LIVE_STALE_WINDOW_MS };
  }
  const baseline = i.lastEventAt ?? i.connectedAt ?? null;
  if (baseline === null) return { live: false, stale: false, nextChangeAtMs: null };
  const dueAt = baseline + LIVE_STALE_WINDOW_MS;
  return nowMs >= dueAt
    ? { live: false, stale: true, nextChangeAtMs: null }
    : { live: false, stale: false, nextChangeAtMs: dueAt };
}

export interface LiveLabelDeps {
  clock: { nowMs(): number };
  setTimer: (atMs: number, fn: () => void) => () => void;
  setLabel: (value: 'LIVE' | null) => void;
  /** Called when `live` or `stale` changes, so the snapshot can be republished. */
  onChange?: (d: DerivedLive) => void;
}

/** Owns the `LIVE` label value and one timer armed at `nextChangeAtMs`. */
export class LiveLabelTracker {
  private labelled = false;
  private stale = false;
  private cancel: (() => void) | null = null;
  private last: LiveInputs | null = null;
  private disposed = false;

  constructor(private readonly d: LiveLabelDeps) {}

  update(i: LiveInputs): void {
    if (this.disposed) return;
    this.last = i;
    this.cancel?.();
    this.cancel = null;
    const derived = deriveLive(i, this.d.clock.nowMs());
    const changed = derived.live !== this.labelled || derived.stale !== this.stale;
    if (derived.live !== this.labelled) {
      this.labelled = derived.live;
      this.d.setLabel(derived.live ? 'LIVE' : null);
    }
    this.stale = derived.stale;
    if (derived.nextChangeAtMs !== null) {
      this.cancel = this.d.setTimer(derived.nextChangeAtMs, () => {
        this.cancel = null;
        if (this.last !== null) this.update(this.last);
      });
    }
    if (changed) this.d.onChange?.(derived);
  }

  isLive(): boolean {
    return this.labelled;
  }

  dispose(): void {
    this.disposed = true;
    this.cancel?.();
    this.cancel = null;
    if (this.labelled) {
      this.labelled = false;
      this.d.setLabel(null);
    }
  }
}
