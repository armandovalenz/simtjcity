import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createThrottle } from './announce-throttle';
function harness(interval = 500) {
  let clock = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const emitted: { at: number; message: string }[] = [];
  const throttle = createThrottle(
    interval,
    () => clock,
    (fn, ms) => {
      const timer = { at: clock + ms, fn };
      timers.push(timer);
      return () => {
        timers.splice(timers.indexOf(timer), 1);
      };
    },
    (message) => emitted.push({ at: clock, message }),
  );
  const advance = (to: number) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (next === undefined || next.at > to) break;
      timers.shift();
      clock = next.at;
      next.fn();
    }
    clock = to;
  };
  return { throttle, advance, emitted, at: (t: number) => (clock = t) };
}
describe('createThrottle (R13.17)', () => {
  it('delivers the first message at once and holds the next within 500 ms', () => {
    const h = harness();
    h.throttle.push('a');
    h.advance(100);
    h.throttle.push('b');
    h.advance(200);
    h.throttle.push('c');
    expect(h.emitted).toEqual([{ at: 0, message: 'a' }]);
    h.advance(500);
    expect(h.emitted).toEqual([
      { at: 0, message: 'a' },
      { at: 500, message: 'c' },
    ]);
  });
  it('does not repeat an unchanged message', () => {
    const h = harness();
    h.throttle.push('a');
    h.advance(1000);
    h.throttle.push('a');
    expect(h.emitted).toHaveLength(1);
  });
  it('never emits twice within the interval, for any push times', () => {
    fc.assert(
      fc.property(fc.array(fc.nat({ max: 400 }), { minLength: 1, maxLength: 30 }), (gaps) => {
        const h = harness();
        let t = 0;
        gaps.forEach((gap, i) => {
          t += gap;
          h.advance(t);
          h.throttle.push(`m${String(i)}`);
        });
        h.advance(t + 1000);
        for (let i = 1; i < h.emitted.length; i += 1) {
          expect((h.emitted[i]?.at ?? 0) - (h.emitted[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(500);
        }
        // the last distinct message is always delivered
        expect(h.emitted.at(-1)?.message).toBe(`m${String(gaps.length - 1)}`);
      }),
    );
  });
});
