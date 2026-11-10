import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSimulationClock } from './clock.js';
import { TICKS_PER_SECOND } from './constants.js';
import { interpolateAt } from './interpolator.js';
import { arbTrackWindow } from './testing/arbitraries.js';

// Seeking exactly to the end and then playing restarts at 0 (PB-8, tested in clock.test.ts),
// so the seek position stays before the end.
const arbBeforeEnd = fc.double({ min: 0, max: 0.99, noNaN: true });

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 5: Seeking then playing equals playing from the start
  it('Property 5: Seeking then playing equals playing from the start (Validates: Requirements 4.11)', () => {
    fc.assert(
      fc.property(arbTrackWindow, arbBeforeEnd, arbBeforeEnd, (w, a, b) => {
        const durationSeconds = Math.max(1, w.endSimTimeSeconds);
        const targetTicks = Math.round(Math.max(a, b) * durationSeconds * TICKS_PER_SECOND);
        const seekTicks = Math.round(Math.min(a, b) * durationSeconds * TICKS_PER_SECOND);

        const played = createSimulationClock({ durationSeconds });
        played.play();
        played.advance(targetTicks / TICKS_PER_SECOND);

        const sought = createSimulationClock({ durationSeconds });
        sought.seek(seekTicks / TICKS_PER_SECOND);
        sought.play();
        sought.advance((targetTicks - seekTicks) / TICKS_PER_SECOND);

        // Both clocks land on the same tick, so the scene at that tick is identical.
        expect(sought.snapshot().timeTicks).toBe(played.snapshot().timeTicks);
        expect(interpolateAt(w, sought.snapshot().timeSeconds)).toEqual(
          interpolateAt(w, played.snapshot().timeSeconds),
        );
      }),
    );
  });
});
