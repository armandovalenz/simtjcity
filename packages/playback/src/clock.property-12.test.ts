import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSimulationClock } from './clock.js';
import { PLAYBACK_SPEEDS, TICKS_PER_SECOND } from './constants.js';
import { arbClockOps } from './testing/arbitraries.js';

const DURATION_SECONDS = 120;
const SAMPLE_SECONDS = 2.5;

/* The reference model is inlined in the property below with plain integer arithmetic. */

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 12: The clock matches its reference model
  it('Property 12: The clock matches its reference model (Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6, 8.9)', () => {
    fc.assert(
      fc.property(arbClockOps, (ops) => {
        // Property 12 covers a clock with Repeat off; Property 21 covers Repeat.
        expect(ops.some((o) => o.op === 'setLoop')).toBe(false);
        const clock = createSimulationClock({
          durationSeconds: DURATION_SECONDS,
          sampleIntervalSeconds: SAMPLE_SECONDS,
        });
        const durationTicks = DURATION_SECONDS * TICKS_PER_SECOND;
        const sampleTicks = SAMPLE_SECONDS * TICKS_PER_SECOND;
        let time = 0;
        let speedQ = 4; // speed 1 in quarters
        let remainder = 0;
        let intent = false;
        let blocked = false;
        const clamp = (n: number): number => Math.min(durationTicks, Math.max(0, n));

        for (const o of ops) {
          switch (o.op) {
            case 'play':
              if (!(intent && time < durationTicks)) {
                if (time >= durationTicks) {
                  time = 0;
                  remainder = 0;
                }
                intent = true;
              }
              clock.play();
              break;
            case 'pause':
              intent = false;
              clock.pause();
              break;
            case 'seek':
              if (!Number.isNaN(o.value)) {
                time = clamp(Math.round(o.value * TICKS_PER_SECOND));
                remainder = 0;
              }
              clock.seek(o.value);
              break;
            case 'setSpeed': {
              const valid = (PLAYBACK_SPEEDS as readonly number[]).includes(o.value);
              if (valid) {
                speedQ = o.value * 4;
                remainder = 0;
              }
              expect(clock.setSpeed(o.value).ok).toBe(valid);
              break;
            }
            case 'step':
              time = clamp(
                o.direction === 1
                  ? (Math.floor(time / sampleTicks) + 1) * sampleTicks
                  : (Math.ceil(time / sampleTicks) - 1) * sampleTicks,
              );
              remainder = 0;
              intent = false;
              clock.step(o.direction);
              break;
            case 'advance':
              if (intent && !blocked && Number.isFinite(o.value) && o.value > 0) {
                const total = Math.round(o.value * TICKS_PER_SECOND) * speedQ + remainder;
                const sim = Math.floor(total / 4);
                remainder = total - sim * 4;
                time = Math.min(durationTicks, time + sim);
                if (time >= durationTicks) {
                  intent = false;
                  remainder = 0;
                }
              }
              clock.advance(o.value);
              break;
            case 'setBlocked':
              blocked = o.value;
              clock.setBlocked(o.value);
              break;
          }
          const s = clock.snapshot();
          expect(s.timeTicks).toBe(time);
          expect(s.playIntent).toBe(intent);
          expect(s.isPlaying).toBe(intent && !blocked);
          expect(s.timeTicks).toBeGreaterThanOrEqual(0);
          expect(s.timeTicks).toBeLessThanOrEqual(durationTicks);
          expect(Number.isInteger(s.timeTicks)).toBe(true);
        }
      }),
    );
  });
});
