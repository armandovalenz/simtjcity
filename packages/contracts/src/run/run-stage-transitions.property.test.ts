// Property 19 (design "Correctness Properties"; Requirement 11.4): a `run.stage`
// event with a given `fromStatus` and `toStatus` is accepted exactly when
// `isAllowedTransition(from, to)` is true, which is exactly the pairs in
// `RUN_TRANSITIONS`. The generator draws every ordered pair of the nine statuses,
// so every allowed pair and every disallowed pair (including self-transitions and
// edges out of terminal states) is covered; the pair set is finite, so this is an
// exhaustive check over the whole domain.
//
// The reference `inTransitionTable` scans `RUN_TRANSITIONS` directly, independent
// of `isAllowedTransition` and of the schema's refinement.
//
// Validates: Requirements 11.4

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RUN_STATUSES, RUN_TRANSITIONS, isAllowedTransition, type RunStatus } from './lifecycle.js';
import { RunEventSchema } from './run-event.js';

const UUID = '11111111-2222-3333-4444-555555555555';

/** Independent reference: the pair appears in RUN_TRANSITIONS. */
function inTransitionTable(from: RunStatus, to: RunStatus): boolean {
  return RUN_TRANSITIONS.some(([f, t]) => f === from && t === to);
}

function stageEvent(fromStatus: RunStatus, toStatus: RunStatus): unknown {
  return {
    schemaVersion: '1.0.0',
    eventId: 'ev-001',
    runId: 'run-zonario01',
    sequence: 1,
    type: 'run.stage',
    occurredAt: '2026-11-01T09:00:00Z',
    correlationId: UUID,
    fromStatus,
    toStatus,
  };
}

describe('Feature: data-contracts', () => {
  it('Property 19: run.stage carries only allowed transitions (Validates: Requirements 11.4)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...RUN_STATUSES), fc.constantFrom(...RUN_STATUSES), (from, to) => {
        const allowed = inTransitionTable(from, to);
        // isAllowedTransition agrees with the table.
        expect(isAllowedTransition(from, to)).toBe(allowed);
        // The schema accepts the event exactly when the transition is allowed.
        const result = RunEventSchema.safeParse(stageEvent(from, to));
        expect(result.success).toBe(allowed);
        if (!allowed && !result.success) {
          const issue = result.error.issues.find((i) => i.path.join('/') === 'toStatus');
          expect(issue).toBeDefined();
        }
      }),
    );
  });
});
