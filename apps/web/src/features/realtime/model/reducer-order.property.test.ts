// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { initialDisplayedState } from './displayed-state';
import {
  applyEvents,
  lifecycleArbitrary,
  permutationWithDuplicates,
} from './testing/run-event-arbitraries';

const RUN = 'run-prop';

describe('Feature: realtime-mqtt', () => {
  it('Property 10: Arrival order and duplication do not change the final status (Validates: Requirements 3.5)', () => {
    fc.assert(
      fc.property(
        lifecycleArbitrary(RUN).chain((scenario) =>
          fc.tuple(
            fc.constant(scenario),
            permutationWithDuplicates(scenario.events.length),
            permutationWithDuplicates(scenario.events.length),
          ),
        ),
        ([scenario, orderA, orderB]) => {
          const run = (order: number[]) =>
            applyEvents(
              initialDisplayedState(RUN, 'prj-a'),
              order.flatMap((i) => scenario.events[i] ?? []),
            ).state;
          const a = run(orderA);
          const b = run(orderB);
          expect(a.status).toBe(scenario.terminal);
          expect(b.status).toBe(a.status);
          expect(b.progressPercent).toBe(a.progressPercent);
          expect(b.lastEventsSequence).toBe(a.lastEventsSequence);
          // Warnings are kept once per sequence and sorted, whatever the arrival order.
          expect(b.warnings).toEqual(a.warnings);
        },
      ),
    );
  });
});
