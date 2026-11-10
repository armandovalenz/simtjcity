// Feature: 2d-editor, Property 7: Operation order does not change the Effective_Network
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyPatchSet, effectiveNetworkKey } from './effective-network.js';
import { arbNetworkContext, arbPatchSetFor, withPermutation } from './testing/index.js';

describe('Feature: 2d-editor', () => {
  it('Property 7: Operation order does not change the Effective_Network (Validates: Requirements 9.6)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          arbPatchSetFor(ctx)
            .chain(withPermutation)
            .map((pair) => ({ ctx, ...pair })),
        ),
        ({ ctx, original, permuted }) => {
          expect(effectiveNetworkKey(applyPatchSet(ctx, permuted))).toBe(
            effectiveNetworkKey(applyPatchSet(ctx, original)),
          );
        },
      ),
    );
  });
});
