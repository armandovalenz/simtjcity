// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeRealtimeControllerFactory } from './controller';
import { commandsFor } from './registry';
import { TEST_PROJECT_ID, createHarness } from './testing/harness';

const RUNS = ['run-aaa', 'run-bbb', 'run-ccc'] as const;

type Op = { kind: 'start'; run: (typeof RUNS)[number] | null } | { kind: 'stop' };

const opArbitrary: fc.Arbitrary<Op> = fc.oneof(
  fc.constantFrom(...RUNS, null).map((run) => ({ kind: 'start' as const, run })),
  fc.constant({ kind: 'stop' as const }),
);

describe('Feature: realtime-mqtt', () => {
  it('Property 30: Start and stop keep exactly one connection for the right run (Validates: Requirements 13.1, 14.2, 14.6, 14.7, 14.8, 14.11)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArbitrary, { maxLength: 8 }), async (ops) => {
        const h = createHarness();
        // The deps' own run is run-aaa; start(null) means "no argument".
        const handle = makeRealtimeControllerFactory(h.platform)({ ...h.deps, runId: 'run-aaa' });
        let current: string | null = null;
        let expectedConnects = 0;

        for (const op of ops) {
          if (op.kind === 'start') {
            const target = op.run === null ? 'run-aaa' : op.run;
            await (op.run === null
              ? handle.start()
              : handle.start({ projectId: TEST_PROJECT_ID, runId: op.run }));
            if (current !== target) expectedConnects += 1;
            current = target;
          } else {
            handle.stop();
            current = null;
          }
          await h.flush(6);

          const open = h.transport.connections.filter((c) => c.ended === 0);
          if (current === null) {
            expect(open).toHaveLength(0);
            expect(
              commandsFor('run-aaa') ?? commandsFor('run-bbb') ?? commandsFor('run-ccc'),
            ).toBeUndefined();
            expect(h.bus.get('realtime.runState')).toBeNull();
            expect(h.labels.at(-1) ?? null).toBeNull();
          } else {
            // Exactly one open connection, and it is for the current run only.
            expect(open).toHaveLength(1);
            expect(open[0]?.options.url).toContain(`runId=${current}`);
            expect(h.bus.get('realtime.runState')?.runId).toBe(current);
            expect(commandsFor(current)).toBeDefined();
            for (const other of RUNS.filter((r) => r !== current))
              expect(commandsFor(other)).toBeUndefined();
          }
          // Starting the run that is already running never opens another connection.
          expect(h.transport.connects).toHaveLength(expectedConnects);
        }
        handle.stop();
        expect(h.transport.connections.every((c) => c.ended >= 1)).toBe(true);
      }),
    );
  }, 60_000);
});
