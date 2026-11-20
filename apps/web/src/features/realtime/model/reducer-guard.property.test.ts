// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { initialDisplayedState } from './displayed-state';
import { reduceRunStatus, type ReduceOutcome } from './reducer';
import { makeEvent, type RoutedEvent } from './testing/run-event-arbitraries';

const RUN = 'run-prop';
const seq = fc.integer({ min: 0, max: 25 });

const routedArbitrary: fc.Arbitrary<RoutedEvent> = fc.oneof(
  seq.map((s) => ({
    topic: 'events' as const,
    event: makeEvent<'run.progress'>(RUN, s, {
      type: 'run.progress',
      status: 'RUNNING',
      progressPercent: s % 101,
    }),
  })),
  seq.map((s) => ({
    topic: 'events' as const,
    event: makeEvent<'run.stage'>(RUN, s, {
      type: 'run.stage',
      fromStatus: 'PREPARING',
      toStatus: 'RUNNING',
    }),
  })),
  seq.map((s) => ({
    topic: 'events' as const,
    event: makeEvent<'run.warning'>(RUN, s, { type: 'run.warning', code: 'W', message: 'm' }),
  })),
  seq.map((s) => ({
    topic: 'telemetry' as const,
    event: makeEvent<'run.telemetry'>(RUN, s, {
      type: 'run.telemetry',
      sample: { simTimeSeconds: s, part: 1, partCount: 1, vehicles: [] },
    }),
  })),
  fc.tuple(seq, fc.boolean()).map(([s, ok]) => ({
    topic: 'events' as const,
    event: ok
      ? makeEvent<'run.completed'>(RUN, s, {
          type: 'run.completed',
          status: 'SUCCEEDED',
          resultManifestS3Key: 'projects/p/r/m.json',
        })
      : makeEvent<'run.completed'>(RUN, s, { type: 'run.completed', status: 'CANCELLED' }),
  })),
);

describe('Feature: realtime-mqtt', () => {
  it('Property 9: The reducer follows the per-topic sequence guard (Validates: Requirements 3.1, 3.2, 5.5, 5.6)', () => {
    fc.assert(
      fc.property(fc.array(routedArbitrary, { maxLength: 40 }), (inputs) => {
        // Reference model written from the design's rule table, independent of the reducer.
        let lastEvents: number | null = null;
        let lastTelemetry: number | null = null;
        let terminal = false;
        const warningSeqs = new Set<number>();

        let state = initialDisplayedState(RUN, 'prj-a');
        for (const { topic, event } of inputs) {
          let expected: ReduceOutcome;
          if (event.type === 'run.warning') {
            expected = warningSeqs.has(event.sequence) ? 'DUPLICATE' : 'APPLIED';
            warningSeqs.add(event.sequence);
          } else if (event.type === 'run.telemetry') {
            if (terminal) expected = 'TERMINAL_IGNORED';
            else if (lastTelemetry !== null && event.sequence <= lastTelemetry) expected = 'STALE';
            else {
              expected = 'APPLIED';
              lastTelemetry = event.sequence;
            }
          } else if (lastEvents !== null && event.sequence <= lastEvents) expected = 'STALE';
          else if (terminal) expected = 'TERMINAL_IGNORED';
          else {
            expected = 'APPLIED';
            lastEvents = event.sequence;
            if (event.type === 'run.completed') terminal = true;
          }

          const r = reduceRunStatus(state, { kind: 'event', topic, event, receivedAtMs: 10 });
          expect(r.outcome).toBe(expected);
          // 5.6: a sample is handed to the bus exactly when a telemetry event was applied.
          expect(r.telemetry !== null).toBe(
            event.type === 'run.telemetry' && expected === 'APPLIED',
          );
          // A rejected-by-guard event leaves the state object untouched.
          if (expected === 'STALE' || expected === 'TERMINAL_IGNORED' || expected === 'DUPLICATE') {
            expect(r.state).toBe(state);
          }
          state = r.state;
          expect(state.lastEventsSequence).toBe(lastEvents);
          expect(state.lastTelemetrySequence).toBe(lastTelemetry);
        }
      }),
    );
  });
});
