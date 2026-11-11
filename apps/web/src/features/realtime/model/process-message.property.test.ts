// @vitest-environment node
import { telemetrySampleArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { initialDisplayedState } from './displayed-state';
import { processMessage } from './reducer';
import {
  applyEvents,
  encodeEvent,
  lifecycleArbitrary,
  makeEvent,
} from './testing/run-event-arbitraries';

const RUN = 'run-prop';
const MAX = 65_536;

describe('Feature: realtime-mqtt', () => {
  it('Property 8: Rejected messages never change the displayed state (Validates: Requirements 2.1, 2.3, 2.6)', () => {
    const rejectedPayload = fc.oneof(
      fc.uint8Array({ maxLength: 120 }).map((payload) => ({ kind: 'events' as const, payload })),
      fc.string().map((s) => ({ kind: 'events' as const, payload: new TextEncoder().encode(s) })),
      fc
        .integer({ min: 1, max: 50 })
        .map((n) => ({ kind: 'events' as const, payload: new Uint8Array(MAX + n) })),
      // Truncated JSON of a valid event.
      fc.integer({ min: 1, max: 40 }).map((cut) => ({
        kind: 'events' as const,
        payload: encodeEvent(
          makeEvent<'run.warning'>(RUN, 1, { type: 'run.warning', code: 'W', message: 'm' }),
        ).slice(0, cut),
      })),
      // A valid event for another run.
      fc.constant({
        kind: 'events' as const,
        payload: encodeEvent(
          makeEvent<'run.warning'>('run-other', 1, {
            type: 'run.warning',
            code: 'W',
            message: 'm',
          }),
        ),
      }),
      // A valid telemetry event on the Events_Topic.
      telemetrySampleArbitrary.map((sample) => ({
        kind: 'events' as const,
        payload: encodeEvent(makeEvent<'run.telemetry'>(RUN, 2, { type: 'run.telemetry', sample })),
      })),
    );
    fc.assert(
      fc.property(
        lifecycleArbitrary(RUN),
        fc.nat({ max: 12 }),
        rejectedPayload,
        (scenario, prefix, bad) => {
          const { state } = applyEvents(
            initialDisplayedState(RUN, 'prj-a'),
            scenario.events.slice(0, prefix),
          );
          const r = processMessage(state, { ...bad, receivedAtMs: 99 });
          expect(r.outcome).toBe('REJECTED');
          expect(r.rejected).not.toBeNull();
          expect(r.state).toBe(state);
          expect(r.telemetry).toBeNull();
          expect(r.completed).toBe(false);
          expect(r.conflict).toBeNull();
        },
      ),
    );
  });
});
