import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSimulationClock } from './clock.js';
import { PLAYBACK_SPEEDS, TICKS_PER_SECOND } from './constants.js';
import { arbClockOpsWithLoop, arbFrameTimestamps } from './testing/arbitraries.js';
import { frameDeltaTicks } from './clock.js';

const DURATION_SECONDS = 120;
const SAMPLE_SECONDS = 2.5;

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 21: A looping clock equals modular time and is deterministic
  it('Property 21: A looping clock equals modular time and is deterministic (Validates: Requirements 18.11, 18.3, 18.4, 18.5, 18.6, 4.4)', () => {
    // Reference model with plain integer arithmetic, including Repeat.
    fc.assert(
      fc.property(arbClockOpsWithLoop, (ops) => {
        const make = () =>
          createSimulationClock({
            durationSeconds: DURATION_SECONDS,
            sampleIntervalSeconds: SAMPLE_SECONDS,
          });
        const clock = make();
        const twin = make();
        const durationTicks = DURATION_SECONDS * TICKS_PER_SECOND;
        const sampleTicks = SAMPLE_SECONDS * TICKS_PER_SECOND;
        let time = 0;
        let speedQ = 4;
        let remainder = 0;
        let intent = false;
        let blocked = false;
        let loop = false;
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
              twin.play();
              break;
            case 'pause':
              intent = false;
              clock.pause();
              twin.pause();
              break;
            case 'seek':
              if (!Number.isNaN(o.value)) {
                time = clamp(Math.round(o.value * TICKS_PER_SECOND));
                remainder = 0;
              }
              clock.seek(o.value);
              twin.seek(o.value);
              break;
            case 'setSpeed': {
              if ((PLAYBACK_SPEEDS as readonly number[]).includes(o.value)) {
                speedQ = o.value * 4;
                remainder = 0;
              }
              clock.setSpeed(o.value);
              twin.setSpeed(o.value);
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
              twin.step(o.direction);
              break;
            case 'advance':
              if (intent && !blocked && Number.isFinite(o.value) && o.value > 0) {
                const total = Math.round(o.value * TICKS_PER_SECOND) * speedQ + remainder;
                const sim = Math.floor(total / 4);
                remainder = total - sim * 4;
                if (loop) {
                  time = (time + sim) % durationTicks;
                } else {
                  time = Math.min(durationTicks, time + sim);
                  if (time >= durationTicks) {
                    intent = false;
                    remainder = 0;
                  }
                }
              }
              clock.advance(o.value);
              twin.advance(o.value);
              break;
            case 'setBlocked':
              blocked = o.value;
              clock.setBlocked(o.value);
              twin.setBlocked(o.value);
              break;
            case 'setLoop':
              loop = o.value;
              clock.setLoop(o.value);
              twin.setLoop(o.value);
              break;
          }
          const s = clock.snapshot();
          expect(s.timeTicks).toBe(time);
          expect(s.playIntent).toBe(intent);
          expect(s.loop).toBe(loop);
          expect(s.timeTicks).toBeGreaterThanOrEqual(0);
          expect(s.timeTicks).toBeLessThanOrEqual(durationTicks);
          // Determinism: two fresh clocks fed the same sequence agree after every call.
          expect(twin.snapshot()).toEqual(s);
        }
      }),
    );
  });

  // Frame-split case: the same wall time in coarser or finer frames lands on the same tick.
  it('Property 21 (frame split): a looping clock is independent of the frame split (Validates: Requirements 18.11, 18.5)', () => {
    fc.assert(
      fc.property(
        arbFrameTimestamps(250),
        fc.constantFrom(...PLAYBACK_SPEEDS),
        fc.integer({ min: 1, max: 20 }),
        (timestamps, speed, duration) => {
          const run = (stamps: readonly number[]): number => {
            const c = createSimulationClock({ durationSeconds: duration, speed });
            c.setLoop(true);
            c.play();
            let prev: number | null = null;
            for (const now of stamps) {
              c.advance(frameDeltaTicks(prev, now) / TICKS_PER_SECOND);
              prev = now;
            }
            return c.snapshot().timeTicks;
          };
          const refined: number[] = [];
          timestamps.forEach((t, i) => {
            if (i > 0) refined.push(((timestamps[i - 1] as number) + t) / 2);
            refined.push(t);
          });
          expect(run(refined)).toBe(run(timestamps));
        },
      ),
    );
  });
});
