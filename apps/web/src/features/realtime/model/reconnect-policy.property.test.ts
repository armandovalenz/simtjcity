import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reconnectDelayMs } from './reconnect-policy';

describe('Feature: realtime-mqtt', () => {
  it('Property 13: Reconnect delays stay inside the full-jitter envelope (Validates: Requirements 4.2)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10 }),
        fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true }),
        (attempt, r) => {
          const delay = reconnectDelayMs(attempt, () => r);
          const ceiling = Math.min(30_000, 1000 * 2 ** (attempt - 1));
          expect(delay).toBeGreaterThanOrEqual(0);
          expect(delay).toBeLessThan(ceiling);
          expect(delay).toBeLessThanOrEqual(30_000);
        },
      ),
    );
    fc.assert(
      fc.property(fc.oneof(fc.integer({ max: 0 }), fc.integer({ min: 11 })), (attempt) => {
        expect(() => reconnectDelayMs(attempt, () => 0.5)).toThrow(RangeError);
      }),
    );
  });
});
