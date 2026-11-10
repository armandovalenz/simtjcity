// Retry timing (Requirements 5.5 to 5.7): full jitter over 500, 1,000 and 2,000 ms.
export const MAX_RETRIES = 3;
export const BASE_DELAY_MS = 500;

/** `random() * 500 * 2^i`, in `[0, 500 * 2^i)` for `random()` in `[0, 1)`. */
export function retryDelayMs(retryIndex: 0 | 1 | 2, random: () => number): number {
  return random() * BASE_DELAY_MS * 2 ** retryIndex;
}
