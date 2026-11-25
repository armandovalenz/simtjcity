// Feature: 2d-editor, Property 30: Opening and closing a preview is a no-op for the user's work
import { buildNetworkContext } from '@simtj/scenario-engine';
import {
  arbConsistentArtifacts,
  arbEditSequence,
  arbPatchSetFor,
} from '@simtj/scenario-engine/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { must, drive, loadedState, testEnv } from '../testing/fixtures';
import { proposalOf } from '../testing/proposals';

describe('Feature: 2d-editor', () => {
  it("Property 30: Opening and closing a preview is a no-op for the user's work (Validates: Requirements 17.7, 17.10, 17.11, 17.12)", () => {
    fc.assert(
      fc.property(
        arbConsistentArtifacts().chain((artifacts) => {
          const built = buildNetworkContext(artifacts.index, artifacts.roads);
          if (!built.ok) throw new Error('generator produced an inconsistent network');
          return fc.tuple(
            fc.constant(artifacts),
            arbEditSequence(built.context),
            arbPatchSetFor(built.context),
            arbEditSequence(built.context),
          );
        }),
        ([artifacts, userEdits, candidate, editsWhileOpen]) => {
          const env = testEnv();
          let state = loadedState(env, { roads: artifacts.roads });
          state = drive(
            state,
            env,
            userEdits.map((action) => ({ type: 'edit' as const, action })),
          ).state;
          const proposal = proposalOf([candidate.operations], {
            baseNetworkRevisionId: artifacts.roads.networkRevisionId,
          });
          state = { ...state, planning: { kind: 'ready', requestId: 'req-test0001', proposal } };
          const before = {
            working: state.working,
            history: state.history,
            validation: state.validation,
          };

          const opened = drive(state, env, [{ type: 'previewOpened', candidateId: 'c1' }]);
          expect(opened.state.preview).not.toBeNull();
          // Edits, history steps and a save request are ignored while the preview is open (17.10).
          const during = drive(opened.state, env, [
            ...editsWhileOpen.map((action) => ({ type: 'edit' as const, action })),
            { type: 'undo' },
            { type: 'redo' },
            { type: 'saveRequested' },
          ]);
          const closed = drive(during.state, env, [{ type: 'previewClosed' }]);

          expect(closed.state.preview).toBeNull();
          expect(closed.state.working).toEqual(before.working);
          expect(closed.state.history).toEqual(before.history);
          expect(closed.state.validation).toEqual(before.validation);
          // No request of any kind: opening and closing never touches the network (17.12).
          const requests = [...opened.effects, ...during.effects, ...closed.effects].filter(
            (e) => e.kind === 'api' || e.kind === 'fetchArtifact',
          );
          expect(requests).toEqual([]);
          expect(must(closed.state.version).loadedPatchSet).toEqual(
            must(state.version).loadedPatchSet,
          );
        },
      ),
    );
  });
});
