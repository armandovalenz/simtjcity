// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_DISPLAYED_WARNINGS, initialDisplayedState } from './displayed-state';
import { reduceRunStatus } from './reducer';
import { makeEvent } from './testing/run-event-arbitraries';

const RUN = 'run-prop';

describe('Feature: realtime-mqtt', () => {
  it('Property 27: Warnings are kept once per sequence, in any arrival order (Validates: Requirements 3.8, 3.9)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 130 }), { maxLength: 260 }),
        fc.boolean(),
        (sequences, terminalFirst) => {
          const apply = (order: readonly number[]) => {
            let state = initialDisplayedState(RUN, 'prj-a');
            if (terminalFirst) {
              state = reduceRunStatus(state, {
                kind: 'event',
                topic: 'events',
                event: makeEvent<'run.completed'>(RUN, 6_000_001, {
                  type: 'run.completed',
                  status: 'CANCELLED',
                }),
                receivedAtMs: 0,
              }).state;
            }
            let truncatedFlags = 0;
            order.forEach((sequence, i) => {
              const r = reduceRunStatus(state, {
                kind: 'event',
                topic: 'events',
                event: makeEvent<'run.warning'>(RUN, sequence, {
                  type: 'run.warning',
                  code: 'W',
                  message: `m${String(sequence)}`,
                }),
                receivedAtMs: i + 1,
              });
              if (r.warningsTruncatedNow) truncatedFlags += 1;
              state = r.state;
            });
            return { state, truncatedFlags };
          };

          const distinct = [...new Set(sequences)].sort((a, b) => a - b);
          const expected = distinct.slice(Math.max(0, distinct.length - MAX_DISPLAYED_WARNINGS));
          const forward = apply(sequences);
          const backward = apply([...sequences].reverse());

          for (const { state, truncatedFlags } of [forward, backward]) {
            expect(state.warnings.map((w) => w.sequence)).toEqual(expected);
            expect(truncatedFlags).toBeLessThanOrEqual(1);
            // Added while terminal too: the status stays terminal and is not touched.
            if (terminalFirst) expect(state.status).toBe('CANCELLED');
            else expect(state.status).toBeNull();
          }
          // 3.9: with at most 100 distinct sequences there is exactly one entry per sequence.
          if (distinct.length <= MAX_DISPLAYED_WARNINGS) {
            expect(forward.state.warnings).toHaveLength(distinct.length);
            expect(forward.truncatedFlags).toBe(0);
          }
        },
      ),
    );
  });
});
