// Feature: 2d-editor, Property 12: Operation order does not change the Validation_Result
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validatePatchSet } from './index.js';
import { arbNetworkContext, arbPatchSetLikeFor, withPermutation } from '../testing/index.js';

describe('Feature: 2d-editor', () => {
  it('Property 12: Operation order does not change the Validation_Result (Validates: Requirements 10.7)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          arbPatchSetLikeFor(ctx)
            .chain(withPermutation)
            .map((pair) => ({ ctx, ...pair })),
        ),
        ({ ctx, original, permuted }) => {
          expect(validatePatchSet(permuted, ctx)).toEqual(validatePatchSet(original, ctx));
        },
      ),
    );
  });
});
