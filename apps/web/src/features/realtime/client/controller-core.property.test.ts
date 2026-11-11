// @vitest-environment node
import { RunStateSnapshotSchema } from '../../../shared/events/run-state-snapshot';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lifecycleArbitrary, encodeEvent } from '../model/testing/run-event-arbitraries';
import { TEST_PROJECT_ID, TEST_RUN_ID, createHarness } from './testing/harness';

type Op =
  | { kind: 'message'; index: number }
  | { kind: 'garbage'; text: string }
  | { kind: 'drop' }
  | { kind: 'advance'; ms: number };

const opArbitrary: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.nat({ max: 40 }).map((index) => ({ kind: 'message' as const, index })),
  },
  {
    weight: 1,
    arbitrary: fc.string({ maxLength: 30 }).map((text) => ({ kind: 'garbage' as const, text })),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'drop' as const }) },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom(1_000, 5_000, 31_000)
      .map((ms) => ({ kind: 'advance' as const, ms })),
  },
);

describe('Feature: realtime-mqtt', () => {
  it('Property 29: The Run_State_Channel mirrors the controller state and carries no secret (Validates: Requirements 14.3, 14.4)', async () => {
    await fc.assert(
      fc.asyncProperty(
        lifecycleArbitrary(TEST_RUN_ID),
        fc.array(opArbitrary, { maxLength: 12 }),
        async (scenario, ops) => {
          const h = createHarness({ random: () => 0.1 });
          await h.core.run({ projectId: TEST_PROJECT_ID, runId: TEST_RUN_ID });
          await h.flush(6);

          const check = (): void => {
            const onBus = h.bus.get('realtime.runState');
            // Mirror: what is on the bus is the controller's current projection.
            expect(onBus).toEqual(h.core.snapshot());
            if (onBus !== null) {
              expect(RunStateSnapshotSchema.safeParse(onBus).success).toBe(true);
              expect(onBus.runId).toBe(TEST_RUN_ID);
              // LIVE is only ever claimed from a connected, non-terminal, non-stale snapshot.
              if (h.labels.at(-1) === 'LIVE') {
                expect(onBus.connection).toEqual({ kind: 'connected' });
                expect(onBus.displayedState.stale).toBe(false);
                expect(['SUCCEEDED', 'FAILED', 'CANCELLED']).not.toContain(
                  onBus.displayedState.status,
                );
              }
            }
          };
          check();

          for (const op of ops) {
            const conn = h.transport.connections.at(-1);
            if (op.kind === 'message') {
              const m = scenario.events[op.index % scenario.events.length];
              if (m !== undefined) conn?.emit(h.topics[m.topic], encodeEvent(m.event));
            } else if (op.kind === 'garbage') conn?.emit(h.topics.events, op.text);
            else if (op.kind === 'drop') conn?.drop();
            else {
              h.clock.advance(op.ms);
            }
            await h.flush(4);
            check();
          }

          // No secret on the channel, in the logger or in the bus: token, URL, client ID, manifest key.
          const haystack = JSON.stringify([
            h.snapshots,
            h.logger.entries,
            h.bus.get('realtime.runState'),
          ]);
          for (const c of h.transport.connects) {
            const token = decodeURIComponent(c.url.slice(c.url.indexOf('token=') + 6));
            for (const secret of [token, c.url, c.clientId]) expect(haystack).not.toContain(secret);
          }
          expect(haystack).not.toContain('result-manifest.json');
          h.core.shutdown();
          expect(h.bus.get('realtime.runState')).toBeNull();
          expect(h.labels.at(-1) ?? null).toBeNull();
        },
      ),
    );
  }, 60_000);
});
