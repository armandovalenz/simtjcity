import { buildNetworkContext } from '@simtj/scenario-engine';
import { arbConsistentArtifacts, arbEditSequence } from '@simtj/scenario-engine/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { availabilityFor, drive, loadedState, testEnv } from '../testing/fixtures';
import type { EditorEvent } from './events';

// Feature: 2d-editor, Property 29: Read_Only_Mode records nothing and keeps unsaved work after a role change
describe('Feature: 2d-editor', () => {
  it('Property 29: Read_Only_Mode records nothing and keeps unsaved work after a role change (Validates: Requirements 15.8, 15.14)', () => {
    fc.assert(
      fc.property(
        arbConsistentArtifacts().chain((artifacts) => {
          const built = buildNetworkContext(artifacts.index, artifacts.roads);
          if (!built.ok) throw new Error('generator produced an inconsistent network');
          return fc.tuple(
            fc.constant(artifacts),
            arbEditSequence(built.context),
            arbEditSequence(built.context),
          );
        }),
        ([artifacts, whileEditing, whileReadOnly]) => {
          const env = testEnv();
          const state = loadedState(env, { roads: artifacts.roads });
          const edited = drive(
            state,
            env,
            whileEditing.map((action) => ({ type: 'edit' as const, action })),
          );
          const readOnlyEnv = testEnv({ availability: availabilityFor(false) });
          const changed = drive(edited.state, readOnlyEnv, [{ type: 'availabilityChanged' }]);

          // A role change keeps the work (15.14); the notice shows when there was any.
          expect(changed.state.working).toEqual(edited.state.working);
          expect(changed.state.history).toEqual(edited.state.history);
          expect(changed.state.readOnly).toBe(true);
          expect(changed.state.roleChangedNotice).toBe(edited.state.history.past.length > 0);

          // Read-only records nothing and registers no beforeunload (15.8).
          const events: EditorEvent[] = [
            ...whileReadOnly.map((action) => ({ type: 'edit' as const, action })),
            { type: 'undo' },
            { type: 'redo' },
            { type: 'saveRequested' },
          ];
          const after = drive(changed.state, readOnlyEnv, events);
          expect(after.state.working).toEqual(changed.state.working);
          expect(after.state.history).toEqual(changed.state.history);
          expect(after.effects.filter((e) => e.kind === 'api')).toEqual([]);
          expect(after.effects.filter((e) => e.kind === 'beforeUnload' && e.register)).toEqual([]);
        },
      ),
    );
  });
});
