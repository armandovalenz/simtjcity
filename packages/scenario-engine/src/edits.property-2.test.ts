// Feature: 2d-editor, Property 2: Invalid edit inputs are rejected and change nothing
import { canonicalJson } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyEdit } from './edits.js';
import {
  arbInvalidEditFor,
  arbNetworkContext,
  arbPatchSetFor,
  counterOpIds,
  emptyPatchSetFor,
} from './testing/index.js';

describe('Feature: 2d-editor', () => {
  it('Property 2: Invalid edit inputs are rejected and change nothing (Validates: Requirements 2.3, 3.3, 4.3, 4.5)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          fc
            .tuple(arbPatchSetFor(ctx), arbInvalidEditFor(ctx))
            .map(([patchSet, invalid]) => ({ ctx, patchSet, invalid })),
        ),
        ({ ctx, patchSet, invalid }) => {
          // Reversing needs an edge that is two-way in the Effective_Network; an earlier edit may
          // have made it one-way, so that rejection is checked from the base state. So are the
          // signal rejections: a pending add or remove would cancel instead of reject.
          const fromBase = ['TWO_WAY_NOT_REVERSIBLE', 'ALREADY_SIGNALIZED', 'NO_SIGNAL'];
          const current = fromBase.includes(invalid.reason) ? emptyPatchSetFor(ctx) : patchSet;
          const before = canonicalJson(current);
          const result = applyEdit(ctx, current, invalid.action, counterOpIds());
          expect(result).toEqual({ ok: false, reason: invalid.reason });
          expect(canonicalJson(current)).toBe(before);
        },
      ),
    );
  });
});
