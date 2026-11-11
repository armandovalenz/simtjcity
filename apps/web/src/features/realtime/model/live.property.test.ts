// @vitest-environment node
import type { RunStatus } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFakeClock } from '../client/testing/fake-clock';
import { LIVE_STALE_WINDOW_MS, LiveLabelTracker, type ConnectionState } from './live';

type Op =
  | { kind: 'advance'; ms: number }
  | { kind: 'event' }
  | { kind: 'connection'; value: ConnectionState | null }
  | { kind: 'status'; value: RunStatus | null };

const opArbitrary: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.integer({ min: 0, max: 40_000 }).map((ms) => ({ kind: 'advance' as const, ms })),
  },
  { weight: 3, arbitrary: fc.constant({ kind: 'event' as const }) },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<ConnectionState | null>(
        null,
        { kind: 'connected' },
        { kind: 'reconnecting', attempt: 2 },
        { kind: 'offline' },
      )
      .map((value) => ({ kind: 'connection' as const, value })),
  },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<RunStatus | null>(
        null,
        'QUEUED',
        'RUNNING',
        'FINALIZING',
        'SUCCEEDED',
        'FAILED',
        'CANCELLED',
      )
      .map((value) => ({ kind: 'status' as const, value })),
  },
);

describe('Feature: realtime-mqtt', () => {
  it('Property 21: The LIVE label is set only while live, and cleared promptly (Validates: Requirements 9.1, 9.2, 9.3, 9.5, 9.6)', () => {
    fc.assert(
      fc.property(fc.array(opArbitrary, { maxLength: 60 }), (ops) => {
        const clock = createFakeClock(0);
        const calls: Array<'LIVE' | null> = [];
        let label: 'LIVE' | null = null;
        const tracker = new LiveLabelTracker({
          clock,
          setTimer: (atMs, fn) => clock.setTimer(atMs, fn),
          setLabel: (v) => {
            calls.push(v);
            label = v;
          },
        });
        let connection: ConnectionState | null = null;
        let status: RunStatus | null = null;
        let lastEventAt: number | null = null;

        // Reference: written from requirement 9.1, independent of deriveLive.
        const shouldBeLive = (): boolean =>
          connection?.kind === 'connected' &&
          status !== null &&
          !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(status) &&
          lastEventAt !== null &&
          clock.nowMs() - lastEventAt < LIVE_STALE_WINDOW_MS;
        const update = (): void => {
          tracker.update({ connection, status, lastEventAt });
        };
        const check = (): void => {
          expect(label === 'LIVE').toBe(shouldBeLive());
        };

        for (const op of ops) {
          if (op.kind === 'advance')
            clock.advance(op.ms); // timers alone must clear the label
          else {
            if (op.kind === 'event') lastEventAt = clock.nowMs();
            if (op.kind === 'connection') connection = op.value;
            if (op.kind === 'status') status = op.value;
            update();
          }
          check();
        }
        // 9.5: only LIVE or null is ever passed, and never twice in a row.
        calls.forEach((v, i) => {
          expect(['LIVE', null]).toContain(v);
          if (i > 0) expect(v).not.toBe(calls[i - 1]);
        });
        tracker.dispose();
        expect(label).toBeNull();
        expect(clock.pendingTimers()).toBe(0);
      }),
    );
  });
});
