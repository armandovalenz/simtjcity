// Reconnect_Policy (Requirements 4.1, 4.2, 4.8): full jitter, 1 s base, 30 s cap, 10 attempts.
export const RECONNECT_POLICY = {
  baseMs: 1000,
  factor: 2,
  capMs: 30_000,
  maxAttempts: 10,
} as const;

/** `random() × min(cap, base × factor^(n−1))`; `RangeError` outside 1..maxAttempts. */
export function reconnectDelayMs(attempt: number, random: () => number): number {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > RECONNECT_POLICY.maxAttempts) {
    throw new RangeError('reconnect attempt must be an integer from 1 to 10');
  }
  const ceiling = Math.min(
    RECONNECT_POLICY.capMs,
    RECONNECT_POLICY.baseMs * RECONNECT_POLICY.factor ** (attempt - 1),
  );
  return random() * ceiling;
}
