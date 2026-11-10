// Feature: 2d-editor, Property 6: applyPatchSet is pure
import { canonicalJson } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyPatchSet, effectiveNetworkKey } from './effective-network.js';
import { arbNetworkContext, arbPatchSetFor, contextSnapshot } from './testing/index.js';

describe('Feature: 2d-editor', () => {
  it('Property 6: applyPatchSet is pure (Validates: Requirements 9.2)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          arbPatchSetFor(ctx).map((patchSet) => ({ ctx, patchSet })),
        ),
        ({ ctx, patchSet }) => {
          const contextBefore = contextSnapshot(ctx);
          const patchSetBefore = canonicalJson(patchSet);
          const first = applyPatchSet(ctx, patchSet);
          const second = applyPatchSet(ctx, patchSet);
          expect(contextSnapshot(ctx)).toBe(contextBefore);
          expect(canonicalJson(patchSet)).toBe(patchSetBefore);
          expect(effectiveNetworkKey(first)).toBe(effectiveNetworkKey(second));
        },
      ),
    );
  });
});
