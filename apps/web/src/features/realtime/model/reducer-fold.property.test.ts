// @vitest-environment node
import type { RunStatus } from '@simtj/contracts';
import { runArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LIFECYCLE_RANK, initialDisplayedState, isTerminalStatus } from './displayed-state';
import { percentFor, reduceRunStatus } from './reducer';
import { applyEvents, lifecycleArbitrary } from './testing/run-event-arbitraries';

const RUN = 'run-prop';

describe('Feature: realtime-mqtt', () => {
  it('Property 12: Authoritative reads fold by the documented rules (Validates: Requirements 4.4, 4.5, 6.6)', () => {
    fc.assert(
      fc.property(
        lifecycleArbitrary(RUN),
        fc.nat({ max: 14 }),
        runArbitrary,
        (scenario, prefix, run) => {
          const before = applyEvents(
            initialDisplayedState(RUN, 'prj-a'),
            scenario.events.slice(0, prefix),
          ).state;

          // 4.4, 4.5: resync.
          const resync = reduceRunStatus(before, { kind: 'authoritative', run, mode: 'resync' });
          const displayed: RunStatus | null = before.status;
          const expectedStatus: RunStatus = isTerminalStatus(run.status)
            ? run.status
            : displayed !== null && LIFECYCLE_RANK[displayed] > LIFECYCLE_RANK[run.status]
              ? displayed
              : run.status;
          expect(resync.state.status).toBe(expectedStatus);
          expect(resync.state.progressPercent).toBe(
            percentFor(expectedStatus, before.progressPercent),
          );
          expect(resync.state.authoritativeRun).toBe(run);
          const expectConflict =
            isTerminalStatus(run.status) && isTerminalStatus(displayed) && displayed !== run.status;
          expect(resync.conflict !== null).toBe(expectConflict);
          expect(resync.outcome).toBe('FOLDED');
          // The sequence guards are untouched by a read.
          expect(resync.state.lastEventsSequence).toBe(before.lastEventsSequence);
          expect(resync.state.lastTelemetrySequence).toBe(before.lastTelemetrySequence);

          // 6.6: after run.completed the stored status wins, even at a lower rank.
          const after = reduceRunStatus(before, {
            kind: 'authoritative',
            run,
            mode: 'afterCompleted',
          });
          expect(after.state.status).toBe(run.status);
          expect(after.state.authoritativeRun).toBe(run);
          expect(after.conflict !== null).toBe(
            before.lastCompletedStatus !== null && before.lastCompletedStatus !== run.status,
          );
        },
      ),
    );
  });
});
