// Feature: 2d-editor, Property 3: Edit then undo restores the previous state
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyEdit } from './edits.js';
import { applyPatchSet, effectiveNetworkKey } from './effective-network.js';
import { emptyHistory, record, undo } from './history.js';
import { serializePatchSet } from './serialize.js';
import {
  arbEditActionFor,
  arbNetworkContext,
  arbPatchSetFor,
  counterOpIds,
} from './testing/index.js';

describe('Feature: 2d-editor', () => {
  it('Property 3: Edit then undo restores the previous state (Validates: Requirements 5.1, 5.2, 9.4)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          fc
            .tuple(arbPatchSetFor(ctx), arbEditActionFor(ctx))
            .map(([before, action]) => ({ ctx, before, action })),
        ),
        ({ ctx, before, action }) => {
          // Fresh operation IDs must not collide with those already in the patch set.
          const result = applyEdit(ctx, before, action, counterOpIds('f'));
          fc.pre(result.ok);
          const history = record(emptyHistory, before);
          const undone = undo(history, result.patchSet);
          expect(undone).not.toBeNull();
          if (undone === null) return;
          expect(serializePatchSet(undone.patchSet)).toBe(serializePatchSet(before));
          expect(effectiveNetworkKey(applyPatchSet(ctx, undone.patchSet))).toBe(
            effectiveNetworkKey(applyPatchSet(ctx, before)),
          );
          expect(undone.history.future[0]).toBe(result.patchSet);
        },
      ),
    );
  });
});
