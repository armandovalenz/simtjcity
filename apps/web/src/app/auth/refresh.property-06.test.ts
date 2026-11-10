// Feature: web-shell-auth, Property 6: Refresh is due exactly in the last 300 seconds
// Validates: Requirements 2.1
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRefreshScheduler, refreshDueAtSeconds, REFRESH_LEAD_SECONDS } from './refresh';

describe('Property 6: Refresh is due exactly in the last 300 seconds', () => {
  it('requests a refresh exactly when now >= exp - 300', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1_000_000, max: 4_000_000_000 }),
        fc.integer({ min: -700, max: 700 }),
        (exp, offset) => {
          expect(refreshDueAtSeconds(exp)).toBe(exp - REFRESH_LEAD_SECONDS);
          const now = exp - REFRESH_LEAD_SECONDS + offset;
          let due = 0;
          const scheduler = createRefreshScheduler({
            clock: { nowMs: () => now * 1000 },
            timers: { setTimeout: () => 1, clearTimeout: () => undefined },
            onDue: () => {
              due += 1;
            },
          });
          scheduler.schedule(exp);
          expect(scheduler.check()).toBe(offset >= 0);
          expect(due).toBe(offset >= 0 ? 1 : 0);
        },
      ),
    );
  });

  it('fires from the timer and from visibilitychange after a stalled timer', () => {
    let nowMs = 0;
    const hooks: { timerFn: (() => void) | null; listener: (() => void) | null } = {
      timerFn: null,
      listener: null,
    };
    let due = 0;
    const visibility = {
      visibilityState: 'hidden',
      addEventListener: (_t: 'visibilitychange', fn: () => void) => {
        hooks.listener = fn;
      },
      removeEventListener: () => undefined,
    };
    const scheduler = createRefreshScheduler({
      clock: { nowMs: () => nowMs },
      timers: {
        setTimeout: (fn) => {
          hooks.timerFn = fn;
          return 1;
        },
        clearTimeout: () => undefined,
      },
      visibility,
      onDue: () => {
        due += 1;
      },
    });
    scheduler.schedule(1000);
    nowMs = 700_000;
    visibility.visibilityState = 'hidden';
    hooks.listener?.();
    expect(due).toBe(0);
    visibility.visibilityState = 'visible';
    hooks.listener?.();
    expect(due).toBe(1);
    hooks.timerFn?.();
    expect(due).toBe(2);
  });
});
