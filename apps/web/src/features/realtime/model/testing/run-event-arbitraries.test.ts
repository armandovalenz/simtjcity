// @vitest-environment node
import { parseContract } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RUN_STATUS_RANK } from '@simtj/contracts';
import { lifecycleArbitrary, permutationWithDuplicates } from './run-event-arbitraries';

describe('run event generators', () => {
  it('every generated lifecycle event is a valid RunEvent with sequence = rank × 1,000,000 + counter', () => {
    fc.assert(
      fc.property(
        fc.boolean().chain((late) => lifecycleArbitrary('run-gen', { lateProgress: late })),
        (scenario) => {
          for (const { topic, event } of scenario.events) {
            expect(parseContract('RunEvent', JSON.parse(JSON.stringify(event))).ok).toBe(true);
            expect(topic).toBe(event.type === 'run.telemetry' ? 'telemetry' : 'events');
            if (event.type === 'run.stage')
              expect(event.sequence).toBe(RUN_STATUS_RANK[event.toStatus] * 1_000_000);
            if (event.type === 'run.completed') expect(event.sequence).toBe(6_000_001);
          }
          const sequences = scenario.events
            .filter((e) => e.event.type !== 'run.telemetry' || true)
            .map((e) => e.event.sequence);
          expect(new Set(sequences).size).toBe(sequences.length);
        },
      ),
    );
  });

  it('permutationWithDuplicates covers every index', () => {
    fc.assert(
      fc.property(
        fc
          .integer({ min: 1, max: 12 })
          .chain((n) => fc.tuple(fc.constant(n), permutationWithDuplicates(n))),
        ([n, order]) => {
          expect(new Set(order).size).toBe(n);
          expect(order.length).toBeGreaterThanOrEqual(n);
        },
      ),
    );
  });
});
