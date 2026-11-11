import { must } from '../testing/fixtures';
import { buildNetworkContext, serializePatchSet } from '@simtj/scenario-engine';
import { arbConsistentArtifacts, arbEditSequence } from '@simtj/scenario-engine/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { drive, loadedState, testEnv } from '../testing/fixtures';
import { hasUnsavedChanges } from './editor-state';

// Feature: 2d-editor, Property 28: "Unsaved changes" means the patch set differs from the loaded one
describe('Feature: 2d-editor', () => {
  it('Property 28: "Unsaved changes" means the patch set differs from the loaded one (Validates: Requirements 11.5)', () => {
    fc.assert(
      fc.property(
        arbConsistentArtifacts().chain((artifacts) => {
          const built = buildNetworkContext(artifacts.index, artifacts.roads);
          if (!built.ok) throw new Error('generator produced an inconsistent network');
          return fc.tuple(fc.constant(artifacts), arbEditSequence(built.context));
        }),
        ([artifacts, actions]) => {
          const env = testEnv();
          let state = loadedState(env, { roads: artifacts.roads });
          const loaded = serializePatchSet(must(state.version).loadedPatchSet);
          for (const action of actions) {
            state = drive(state, env, [{ type: 'edit', action }]).state;
            const differs = serializePatchSet(must(state.working)) !== loaded;
            expect(hasUnsavedChanges(state)).toBe(differs);
          }
          // Undoing everything returns to the loaded patch set, so the flag clears.
          while (state.history.past.length > 0) {
            state = drive(state, env, [{ type: 'undo' }]).state;
          }
          expect(hasUnsavedChanges(state)).toBe(false);
        },
      ),
    );
  });
});
