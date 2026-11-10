import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSimulationClock, frameDeltaTicks } from './clock.js';
import { MAX_FRAME_DELTA_SECONDS, PLAYBACK_SPEEDS, TICKS_PER_SECOND } from './constants.js';
import { arbFrameTimestamps } from './testing/arbitraries.js';

/** Plays a clock through the frame timestamps the way the Playback_Loop does. */
function playThrough(
  timestamps: readonly number[],
  speed: (typeof PLAYBACK_SPEEDS)[number],
): number {
  const clock = createSimulationClock({ durationSeconds: 86_400, speed });
  clock.play();
  let prev: number | null = null;
  for (const now of timestamps) {
    clock.advance(frameDeltaTicks(prev, now) / TICKS_PER_SECOND);
    prev = now;
  }
  return clock.snapshot().timeTicks;
}

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 13: Simulation time does not depend on the frame rate
  it('Property 13: Simulation time does not depend on the frame rate (Validates: Requirements 4.13, 4.3)', () => {
    fc.assert(
      fc.property(
        arbFrameTimestamps(250),
        fc.constantFrom(...PLAYBACK_SPEEDS),
        (timestamps, speed) => {
          // A finer frame rate: the same endpoints with a frame inserted inside every gap.
          const refined: number[] = [];
          timestamps.forEach((t, i) => {
            if (i > 0) refined.push(((timestamps[i - 1] as number) + t) / 2);
            refined.push(t);
          });
          expect(playThrough(refined, speed)).toBe(playThrough(timestamps, speed));
        },
      ),
    );
  });

  it('Property 13 (gap over 250 ms): a longer gap advances exactly 250 ms (Validates: Requirements 4.13)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 250.01, max: 1e6, noNaN: true, noDefaultInfinity: true }),
        (start, gap) => {
          expect(frameDeltaTicks(start, start + gap)).toBe(
            MAX_FRAME_DELTA_SECONDS * TICKS_PER_SECOND,
          );
        },
      ),
    );
  });
});
