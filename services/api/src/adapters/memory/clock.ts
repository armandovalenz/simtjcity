import type { Clock } from '../../ports/services.js';

/** Default start of a `TestClock`: a fixed instant, never the wall clock. */
export const TEST_CLOCK_START = '2026-01-01T00:00:00.000Z';

/** A manually advanced clock, so no test reads wall-clock time. */
export class TestClock implements Clock {
  private ms: number;

  constructor(start: string | Date = TEST_CLOCK_START) {
    this.ms = new Date(start).getTime();
    if (Number.isNaN(this.ms)) throw new RangeError('invalid start time');
  }

  now(): Date {
    return new Date(this.ms);
  }

  set(to: string | Date): void {
    const ms = new Date(to).getTime();
    if (Number.isNaN(ms)) throw new RangeError('invalid time');
    this.ms = ms;
  }

  advanceMs(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('a clock only moves forward');
    this.ms += ms;
  }

  advanceSeconds(seconds: number): void {
    this.advanceMs(seconds * 1000);
  }
}
