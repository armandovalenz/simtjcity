// Deterministic clock and timer scheduler for tests. `advance` fires due timers in order.
export interface FakeClock {
  nowMs(): number;
  setTimer(atMs: number, fn: () => void): () => void;
  advance(ms: number): void;
  pendingTimers(): number;
}

export function createFakeClock(startMs = 1_000): FakeClock {
  let now = startMs;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    nowMs: () => now,
    setTimer(atMs, fn) {
      const id = (seq += 1);
      timers.set(id, { at: atMs, fn });
      return () => {
        timers.delete(id);
      };
    },
    pendingTimers: () => timers.size,
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next: { id: number; at: number; fn: () => void } | null = null;
        for (const [id, t] of timers) {
          if (
            t.at <= target &&
            (next === null || t.at < next.at || (t.at === next.at && id < next.id))
          ) {
            next = { id, ...t };
          }
        }
        if (next === null) break;
        const t = next;
        timers.delete(t.id);
        now = Math.max(now, t.at);
        t.fn();
      }
      now = target;
    },
  };
}
