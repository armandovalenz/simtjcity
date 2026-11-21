// Rate limit for live-region announcements (scenario-setup-ux R13.17): at most one per interval,
// the latest message wins, and the trailing message is still delivered. Pure over injected `now`
// and `schedule`, so tests do not depend on the wall clock.
export interface Throttle {
  push(message: string): void;
  dispose(): void;
}
export function createThrottle(
  intervalMs: number,
  now: () => number,
  schedule: (fn: () => void, ms: number) => () => void,
  emit: (message: string) => void,
): Throttle {
  let lastEmitAt = Number.NEGATIVE_INFINITY;
  let lastMessage: string | null = null;
  let waiting: string | null = null;
  let cancel: (() => void) | null = null;
  const fire = (message: string): void => {
    lastEmitAt = now();
    lastMessage = message;
    emit(message);
  };
  return {
    push(message) {
      if (message === lastMessage && waiting === null) return;
      const wait = lastEmitAt + intervalMs - now();
      if (wait <= 0 && cancel === null) {
        fire(message);
        return;
      }
      waiting = message;
      if (cancel !== null) return;
      cancel = schedule(
        () => {
          cancel = null;
          const next = waiting;
          waiting = null;
          if (next !== null && next !== lastMessage) fire(next);
        },
        Math.max(wait, 0),
      );
    },
    dispose() {
      cancel?.();
      cancel = null;
      waiting = null;
    },
  };
}
export const ANNOUNCE_INTERVAL_MS = 500;
