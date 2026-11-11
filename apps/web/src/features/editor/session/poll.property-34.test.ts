import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { POLL_INTERVAL_MS, nextPollDelay, pollPlan, type PollEvent } from './poll';

const events = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant('tick' as const), at: fc.integer({ min: 0, max: 100_000 }) }),
    fc.record({
      kind: fc.constant('returned' as const),
      at: fc.integer({ min: 0, max: 100_000 }),
      terminal: fc.boolean(),
      notFound: fc.boolean(),
    }),
  ),
  { maxLength: 60 },
);

// Feature: 2d-editor, Property 34: Status polls are at least 2 seconds apart
describe('Feature: 2d-editor', () => {
  it('Property 34: Status polls are at least 2 seconds apart (Validates: Requirements 17.3, 18.17, 22.22)', () => {
    fc.assert(
      fc.property(events, (raw) => {
        // Event times are sorted: a clock never runs backwards.
        const sorted = [...raw].sort((a, b) => a.at - b.at) as PollEvent[];
        const starts = pollPlan(sorted);
        for (let i = 1; i < starts.length; i += 1) {
          expect((starts[i] as number) - (starts[i - 1] as number)).toBeGreaterThanOrEqual(
            POLL_INTERVAL_MS,
          );
        }
        // No read starts after a terminal status or a NOT_FOUND.
        const stopAt = sorted.find((e) => e.kind === 'returned' && (e.terminal || e.notFound))?.at;
        if (stopAt !== undefined) {
          const afterStop = starts.filter((s) => s > stopAt + POLL_INTERVAL_MS);
          expect(afterStop.length).toBeLessThanOrEqual(0);
        }
      }),
    );
  });

  it('counterexample (seed 2081175917): a tick 1 ms after a returned read waits the full gap', () => {
    expect(
      pollPlan([
        { kind: 'tick', at: 0 },
        { kind: 'returned', at: 0, terminal: false, notFound: false },
        { kind: 'tick', at: 1 },
      ]),
    ).toEqual([0, 2000]);
  });

  it('nextPollDelay is the remaining part of the 2 second gap', () => {
    expect(nextPollDelay(1_000, 1_000)).toBe(2_000);
    expect(nextPollDelay(1_000, 2_500)).toBe(500);
    expect(nextPollDelay(1_000, 9_000)).toBe(0);
  });
});
