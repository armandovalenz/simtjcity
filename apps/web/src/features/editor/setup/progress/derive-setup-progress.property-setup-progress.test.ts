import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { setupInputs } from './arbitraries';
import {
  PREREQUISITES,
  STEP_IDS,
  deriveSetupProgress,
  hasDirectionMismatch,
} from './derive-setup-progress';
// Feature: scenario-setup-ux, Property: setup progress invariants
describe('Feature: scenario-setup-ux', () => {
  it('Property: setup progress invariants (Validates: Requirements 1.4, 11.7)', () => {
    fc.assert(
      fc.property(setupInputs, (inputs) => {
        const p = deriveSetupProgress(inputs);
        // six steps, fixed order, one status each
        expect(p.steps.map((s) => s.id)).toEqual([...STEP_IDS]);
        const status = new Map(p.steps.map((s) => [s.id, s.status]));
        p.steps.forEach((s) => {
          const missing = PREREQUISITES[s.id].filter((id) => status.get(id) !== 'done');
          const mismatch =
            s.id === 'build' && !inputs.scenarioExists && hasDirectionMismatch(inputs);
          // a prerequisite not done (or, for build, a direction mismatch) <=> blocked
          expect(s.status === 'blocked').toBe(missing.length > 0 || mismatch);
          if (s.status === 'blocked') {
            expect(s.blockedBy).toBe(missing[0] ?? 'entrances');
            expect(s.reasonKey).toBeDefined();
          } else {
            expect(s.blockedBy).toBeUndefined();
          }
        });
        // Entrances and Trips never block each other
        for (const id of ['entrances', 'trips'] as const) {
          const v = p.steps.find((s) => s.id === id);
          if (v?.status === 'blocked') expect(v.blockedBy).toBe('places');
        }
        // exactly one current step: the first step that is not done, else create
        const open = p.steps.filter((s) => s.status !== 'done');
        // a build blocked only by a direction mismatch points at the Entrances step
        const first = open[0];
        expect(p.current).toBe(
          first === undefined ? 'create' : first.status === 'blocked' ? first.blockedBy : first.id,
        );
        expect(STEP_IDS.filter((id) => id === p.current)).toHaveLength(1);
        // the current step is never blocked
        expect(p.steps.find((s) => s.id === p.current)?.status).not.toBe('blocked');
      }),
    );
  });
  it('is deterministic: the same inputs give an equal result', () => {
    fc.assert(
      fc.property(setupInputs, (inputs) => {
        expect(deriveSetupProgress(inputs)).toEqual(deriveSetupProgress(structuredClone(inputs)));
      }),
    );
  });
});
