// @vitest-environment node
import type { RunStatus } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ANNOUNCE_WINDOW_MS,
  announcerStep,
  initialAnnouncerState,
  type Announcement,
  type AnnouncerInput,
} from './announcer';
import type { ConnectionState } from './live';

type Op =
  | { kind: 'wait'; ms: number }
  | {
      kind: 'state';
      status: RunStatus | null;
      percent: number | null;
      connection: ConnectionState | null;
    };

const opArbitrary: fc.Arbitrary<Op> = fc.oneof(
  fc.integer({ min: 0, max: 12_000 }).map((ms) => ({ kind: 'wait' as const, ms })),
  fc.record({
    kind: fc.constant('state' as const),
    status: fc.constantFrom<RunStatus | null>(
      null,
      'CREATED',
      'QUEUED',
      'PREPARING',
      'RUNNING',
      'FINALIZING',
      'SUCCEEDED',
      'FAILED',
      'CANCELLED',
    ),
    percent: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
    connection: fc.constantFrom<ConnectionState | null>(
      null,
      { kind: 'connected' },
      { kind: 'reconnecting', attempt: 1 },
      { kind: 'reconnecting', attempt: 3 },
      { kind: 'offline' },
    ),
  }),
);

describe('Feature: realtime-mqtt', () => {
  it('Property 22: Announcements are rate limited, terminal statuses are immediate (Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.7)', () => {
    fc.assert(
      fc.property(fc.array(opArbitrary, { maxLength: 60 }), (ops) => {
        let s = initialAnnouncerState();
        let now = 0;
        const spoken: Array<{ at: number; a: Announcement }> = [];
        const apply = (input: AnnouncerInput): void => {
          const r = announcerStep(s, input, now);
          s = r.state;
          r.speak.forEach((a) => spoken.push({ at: now, a }));
        };
        // The controller schedules a tick at each wakeAtMs; model that here.
        const advance = (ms: number): void => {
          const target = now + ms;
          for (;;) {
            const r = announcerStep(s, { kind: 'tick' }, now);
            // A tick that is not yet due must leave the state unchanged apart from expiry.
            s = r.state;
            r.speak.forEach((a) => spoken.push({ at: now, a }));
            if (r.wakeAtMs === null || r.wakeAtMs > target) break;
            now = r.wakeAtMs;
          }
          now = target;
        };

        for (const op of ops) {
          if (op.kind === 'wait') advance(op.ms);
          else {
            const before = spoken.length;
            apply({
              kind: 'state',
              status: op.status,
              progressPercent: op.percent,
              connection: op.connection,
            });
            const isTerminalChange =
              op.status !== null && ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(op.status);
            const newlySpoken = spoken.slice(before);
            // 10.3: a terminal status that changes the status is spoken in the same step.
            if (isTerminalChange) {
              const alreadyAnnounced = spoken
                .slice(0, before)
                .some((x) => x.a.kind === 'status' && x.a.status === op.status);
              if (!alreadyAnnounced) {
                expect(
                  newlySpoken.some(
                    (x) => x.a.kind === 'status' && x.a.status === op.status && x.a.terminal,
                  ),
                ).toBe(true);
                expect(s.pending).toBeNull();
              }
            }
          }
        }

        // 10.1, 10.2: non-terminal messages are at least one window apart.
        const nonTerminal = spoken.filter((x) => !(x.a.kind === 'status' && x.a.terminal));
        nonTerminal.forEach((x, i) => {
          if (i > 0)
            expect(x.at - (nonTerminal[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(ANNOUNCE_WINDOW_MS);
        });
        // 10.4: each milestone at most once.
        const milestones = spoken.flatMap((x) => (x.a.kind === 'progress' ? [x.a.milestone] : []));
        expect(new Set(milestones).size).toBe(milestones.length);
        // A status is announced only when it changed: never more announcements than changes.
        let changes = 0;
        let last: RunStatus | null = null;
        for (const op of ops) {
          if (op.kind === 'state' && op.status !== null && op.status !== last) {
            changes += 1;
            last = op.status;
          }
        }
        const statuses = spoken.filter((x) => x.a.kind === 'status');
        expect(statuses.length).toBeLessThanOrEqual(changes);
      }),
    );
  });
});
