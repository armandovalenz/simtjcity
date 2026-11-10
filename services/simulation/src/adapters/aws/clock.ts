import type { Clock } from '../../ports/clock.js';

/** The real clock. Tests inject `TestClock` instead. */
export class SystemClock implements Clock {
  nowIso(): string {
    return new Date().toISOString();
  }
  nowMs(): number {
    return Date.now();
  }
}
