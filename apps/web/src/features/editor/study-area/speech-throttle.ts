// At most one announcement per interval, newest text wins, and the last text is never dropped
// (scenario-setup-ux R13.17: box size and validity, at most once per 500 ms). Reads no clock: the
// interval is a scheduled callback, so a test drives it with fake timers.
export const ANNOUNCE_INTERVAL_MS = 500;

export interface SpeechThrottle {
  push(text: string): void;
  /** Cancels a pending timer; a queued text is dropped. */
  dispose(): void;
}

export function createSpeechThrottle(
  speak: (text: string) => void,
  intervalMs: number = ANNOUNCE_INTERVAL_MS,
  schedule: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
  cancel: (handle: unknown) => void = (h) => {
    clearTimeout(h as ReturnType<typeof setTimeout>);
  },
): SpeechThrottle {
  let last: string | null = null;
  let pending: string | null = null;
  let handle: unknown = null;
  const release = (): void => {
    handle = null;
    if (pending === null) return;
    const next = pending;
    pending = null;
    speak(next);
    handle = schedule(release, intervalMs);
  };
  return {
    push(text) {
      if (text === last) return;
      last = text;
      if (handle !== null) {
        pending = text;
        return;
      }
      speak(text);
      handle = schedule(release, intervalMs);
    },
    dispose() {
      if (handle !== null) cancel(handle);
      handle = null;
      pending = null;
    },
  };
}
