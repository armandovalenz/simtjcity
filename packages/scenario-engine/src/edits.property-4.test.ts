// Feature: 2d-editor, Property 4: Undo everything then redo everything returns to the end state
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyEdit } from './edits.js';
import { MAX_UNDO_ENTRIES, emptyHistory, record, redo, undo } from './history.js';
import { serializePatchSet } from './serialize.js';
import {
  arbEditSequence,
  arbNetworkContext,
  counterOpIds,
  emptyPatchSetFor,
} from './testing/index.js';

describe('Feature: 2d-editor', () => {
  it('Property 4: Undo everything then redo everything returns to the end state (Validates: Requirements 5.3, 9.5)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          arbEditSequence(ctx).map((actions) => ({ ctx, actions })),
        ),
        ({ ctx, actions }) => {
          const ids = counterOpIds();
          const start = emptyPatchSetFor(ctx);
          let current = start;
          let history = emptyHistory;
          let accepted = 0;
          for (const action of actions) {
            const result = applyEdit(ctx, current, action, ids);
            if (!result.ok) continue;
            history = record(history, current);
            current = result.patchSet;
            accepted += 1;
          }
          expect(accepted).toBeLessThanOrEqual(MAX_UNDO_ENTRIES);
          const end = serializePatchSet(current);

          let state = current;
          for (let i = 0; i < accepted; i += 1) {
            const undone = undo(history, state);
            expect(undone).not.toBeNull();
            if (undone === null) return;
            history = undone.history;
            state = undone.patchSet;
          }
          expect(serializePatchSet(state)).toBe(serializePatchSet(start));
          expect(undo(history, state)).toBeNull();

          for (let i = 0; i < accepted; i += 1) {
            const redone = redo(history, state);
            expect(redone).not.toBeNull();
            if (redone === null) return;
            history = redone.history;
            state = redone.patchSet;
          }
          expect(serializePatchSet(state)).toBe(end);
          expect(redo(history, state)).toBeNull();
        },
      ),
    );
  });
});
