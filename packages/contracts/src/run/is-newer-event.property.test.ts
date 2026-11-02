// Property 20 (design "Correctness Properties"; Requirement 11.9):
// `isNewerEvent(lastSequence, event)` is true exactly when `lastSequence` is null
// or `event.sequence > lastSequence`. The generator draws any valid `RunEvent`
// (so `sequence` is a non-negative safe integer) and a `lastSequence` that is
// null or a non-negative safe integer, concentrated near the event's own sequence
// so the boundary (equal, one below, one above) is exercised.
//
// Validates: Requirements 11.9

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { runEventArbitrary } from '../testing/arbitraries.js';
import { isNewerEvent, type RunEvent } from './run-event.js';

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

describe('Feature: data-contracts', () => {
  it('Property 20: isNewerEvent orders by sequence only (Validates: Requirements 11.9)', () => {
    fc.assert(
      fc.property(
        runEventArbitrary,
        fc.oneof(
          fc.constant(null),
          fc.integer({ min: 0, max: MAX_SAFE }),
          // Values near the event's own sequence are added per-run below.
        ),
        fc.integer({ min: -2, max: 2 }),
        (rawEvent, lastSequenceBase, delta) => {
          const event = rawEvent as unknown as RunEvent;
          // Mix in a lastSequence close to the event sequence to hit the boundary.
          const near = event.sequence + delta;
          const lastSequence =
            lastSequenceBase === null
              ? near >= 0 && delta === 0
                ? null
                : near >= 0
                  ? near
                  : null
              : lastSequenceBase;

          const expected = lastSequence === null || event.sequence > lastSequence;
          expect(isNewerEvent(lastSequence, event)).toBe(expected);

          // Explicit boundary cases around the event's own sequence.
          expect(isNewerEvent(null, event)).toBe(true);
          expect(isNewerEvent(event.sequence, event)).toBe(false);
          if (event.sequence > 0) {
            expect(isNewerEvent(event.sequence - 1, event)).toBe(true);
          }
          if (event.sequence < MAX_SAFE) {
            expect(isNewerEvent(event.sequence + 1, event)).toBe(false);
          }
        },
      ),
    );
  });
});
