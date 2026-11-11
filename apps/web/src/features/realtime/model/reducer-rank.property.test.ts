// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LIFECYCLE_RANK, initialDisplayedState, isTerminalStatus } from './displayed-state';
import { reduceRunStatus } from './reducer';
import {
  lifecycleArbitrary,
  makeEvent,
  permutationWithDuplicates,
} from './testing/run-event-arbitraries';

const RUN = 'run-prop';

describe('Feature: realtime-mqtt', () => {
  it('Property 11: The displayed status never moves backward, and terminal is absorbing (Validates: Requirements 3.3, 3.4, 3.6)', () => {
    fc.assert(
      fc.property(
        fc
          .boolean()
          .chain((late) =>
            lifecycleArbitrary(RUN, { lateProgress: late }).chain((scenario) =>
              fc.tuple(fc.constant(scenario), permutationWithDuplicates(scenario.events.length)),
            ),
          ),
        ([scenario, order]) => {
          let state = initialDisplayedState(RUN, 'prj-a');
          let rank = -1;
          let terminalStatus: string | null = null;
          order.forEach((index, step) => {
            const routed = scenario.events[index];
            if (routed === undefined) return;
            const { topic, event } = routed;
            const r = reduceRunStatus(state, { kind: 'event', topic, event, receivedAtMs: step });
            state = r.state;
            if (state.status !== null) {
              expect(LIFECYCLE_RANK[state.status]).toBeGreaterThanOrEqual(rank);
              rank = LIFECYCLE_RANK[state.status];
            }
            if (terminalStatus !== null) {
              // 3.6: nothing but a Run read changes a terminal status; progress, stage and
              // telemetry are ignored (3.4).
              expect(state.status).toBe(terminalStatus);
              if (event.type !== 'run.warning') {
                expect(['STALE', 'TERMINAL_IGNORED']).toContain(r.outcome);
              }
            } else if (isTerminalStatus(state.status)) {
              terminalStatus = state.status;
            }
          });
        },
      ),
    );
    const chain = [
      'CREATED',
      'VALIDATING',
      'QUEUED',
      'PREPARING',
      'RUNNING',
      'FINALIZING',
    ] as const;
    const step = fc.record({
      index: fc.integer({ min: 0, max: chain.length - 2 }),
      kind: fc.constantFrom('stage', 'progress', 'completed'),
      gap: fc.integer({ min: 1, max: 5 }),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
        let state = initialDisplayedState(RUN, 'prj-a');
        let sequence = 0;
        let rank = -1;
        let terminal: string | null = null;
        steps.forEach((st, i) => {
          sequence += st.gap;
          const from = chain[st.index] ?? 'CREATED';
          const to = chain[st.index + 1] ?? 'VALIDATING';
          const event =
            st.kind === 'stage'
              ? makeEvent<'run.stage'>(RUN, sequence, {
                  type: 'run.stage',
                  fromStatus: from,
                  toStatus: to,
                })
              : st.kind === 'progress'
                ? makeEvent<'run.progress'>(RUN, sequence, {
                    type: 'run.progress',
                    status: 'RUNNING',
                    progressPercent: 10,
                  })
                : makeEvent<'run.completed'>(RUN, sequence, {
                    type: 'run.completed',
                    status: 'CANCELLED',
                  });
          state = reduceRunStatus(state, {
            kind: 'event',
            topic: 'events',
            event,
            receivedAtMs: i,
          }).state;
          if (state.status !== null) {
            expect(LIFECYCLE_RANK[state.status]).toBeGreaterThanOrEqual(rank);
            rank = LIFECYCLE_RANK[state.status];
          }
          if (terminal !== null) expect(state.status).toBe(terminal);
          else if (isTerminalStatus(state.status)) terminal = state.status;
        });
      }),
    );
  });
});
