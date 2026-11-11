import { describe, expect, it } from 'vitest';
import { RECONNECT_POLICY, reconnectDelayMs } from './reconnect-policy';

describe('reconnectDelayMs', () => {
  it('attempt 1 with random just below 1 stays under 1,000 ms', () => {
    expect(reconnectDelayMs(1, () => 0.999)).toBeCloseTo(999, 6);
  });
  it('attempt 10 is capped at 30,000 ms', () => {
    expect(reconnectDelayMs(10, () => 0.999999)).toBeLessThanOrEqual(RECONNECT_POLICY.capMs);
    expect(reconnectDelayMs(10, () => 1)).toBe(30_000);
    expect(reconnectDelayMs(6, () => 1)).toBe(30_000);
    expect(reconnectDelayMs(5, () => 1)).toBe(16_000);
  });
  it('attempts 0 and 11 throw RangeError', () => {
    expect(() => reconnectDelayMs(0, () => 0.5)).toThrow(RangeError);
    expect(() => reconnectDelayMs(11, () => 0.5)).toThrow(RangeError);
    expect(() => reconnectDelayMs(1.5, () => 0.5)).toThrow(RangeError);
  });
});
