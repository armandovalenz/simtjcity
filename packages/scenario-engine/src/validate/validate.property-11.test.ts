// Feature: 2d-editor, Property 11: Validation is deterministic and sorted
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareIssues } from './order.js';
import { validatePatchSet } from './index.js';
import { arbAnyInputFor, arbNetworkContext } from '../testing/index.js';

describe('Feature: 2d-editor', () => {
  it('Property 11: Validation is deterministic and sorted (Validates: Requirements 10.6)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) => arbAnyInputFor(ctx).map((input) => ({ ctx, input }))),
        ({ ctx, input }) => {
          const first = validatePatchSet(input, ctx);
          const second = validatePatchSet(input, ctx);
          expect(second).toEqual(first);
          for (let i = 1; i < first.issues.length; i += 1) {
            const previous = first.issues[i - 1];
            const current = first.issues[i];
            if (previous !== undefined && current !== undefined) {
              expect(compareIssues(previous, current)).toBeLessThanOrEqual(0);
            }
          }
        },
      ),
    );
  });
});
