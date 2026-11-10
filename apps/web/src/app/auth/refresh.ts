// Refresh timing and single-flight (Requirements 2.1, 2.2).

export const REFRESH_LEAD_SECONDS = 300;

export interface Clock {
  nowMs(): number;
}

export const systemClock: Clock = { nowMs: () => Date.now() };

export function refreshDueAtSeconds(accessExp: number): number {
  return accessExp - REFRESH_LEAD_SECONDS;
}

/** Due exactly when `now >= exp - 300`. */
export function isRefreshDue(nowSeconds: number, accessExp: number): boolean {
  return nowSeconds >= refreshDueAtSeconds(accessExp);
}

/** Concurrent callers share one run of `task`; the next call after it settles starts a new run. */
export function createSingleFlight<T>(task: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return () => {
    if (inFlight === null) {
      inFlight = task().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };
}

export interface TimerApi {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface VisibilitySource {
  readonly visibilityState: string;
  addEventListener(type: 'visibilitychange', fn: () => void): void;
  removeEventListener(type: 'visibilitychange', fn: () => void): void;
}

export interface RefreshSchedulerDeps {
  clock: Clock;
  timers: TimerApi;
  visibility?: VisibilitySource;
  /** Called when a refresh is due. */
  onDue: () => void;
}

export interface RefreshScheduler {
  schedule(accessExp: number): void;
  /** Calls `onDue` when the due time has passed. Returns whether it did. */
  check(): boolean;
  cancel(): void;
}

/** A timer plus a `visibilitychange` check, because timers stall in background tabs (design). */
export function createRefreshScheduler(deps: RefreshSchedulerDeps): RefreshScheduler {
  let exp: number | null = null;
  let handle: unknown = null;

  const onVisibility = (): void => {
    if (deps.visibility?.visibilityState === 'visible') check();
  };

  function check(): boolean {
    if (exp === null || !isRefreshDue(deps.clock.nowMs() / 1000, exp)) return false;
    deps.onDue();
    return true;
  }

  function stopTimer(): void {
    if (handle !== null) deps.timers.clearTimeout(handle);
    handle = null;
  }

  return {
    schedule(accessExp) {
      stopTimer();
      exp = accessExp;
      if (handle === null && deps.visibility) {
        deps.visibility.removeEventListener('visibilitychange', onVisibility);
        deps.visibility.addEventListener('visibilitychange', onVisibility);
      }
      const waitMs = Math.max(0, refreshDueAtSeconds(accessExp) * 1000 - deps.clock.nowMs());
      handle = deps.timers.setTimeout(() => {
        handle = null;
        check();
      }, waitMs);
    },
    check,
    cancel() {
      stopTimer();
      exp = null;
      deps.visibility?.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
