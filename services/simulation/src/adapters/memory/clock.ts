import type { Clock } from '../../ports/clock.js';

/** Default start of a `TestClock`: a fixed instant, never the wall clock. */
export const TEST_CLOCK_START = '2026-01-01T00:00:00.000Z';

/** A manually advanced clock, so no test reads wall-clock time. */
export class TestClock implements Clock {
  private ms: number;
  constructor(start: string = TEST_CLOCK_START) {
    this.ms = Date.parse(start);
    if (Number.isNaN(this.ms)) throw new RangeError('invalid start time');
  }
  nowIso(): string {
    return new Date(this.ms).toISOString();
  }
  nowMs(): number {
    return this.ms;
  }
  advanceMs(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('a clock only moves forward');
    this.ms += ms;
  }
}
