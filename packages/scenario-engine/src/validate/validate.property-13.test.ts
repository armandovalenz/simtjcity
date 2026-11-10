// Feature: 2d-editor, Property 13: Validity counts errors only, and the cap is exact
import {
  MAX_FIELD_ERRORS,
  MAX_OPERATIONS_PER_PATCH_SET,
  CURRENT_SCHEMA_VERSION,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validatePatchSet } from './index.js';
import { arbNetworkContext, arbPatchSetFor } from '../testing/index.js';

const EARLY_CODES = new Set([
  'VALIDATION_ERROR',
  'NETWORK_REVISION_MISMATCH',
  'UNKNOWN_REFERENCE',
  'INVALID_OPERATION_TARGET',
  'CONFLICTING_OPERATIONS',
]);

describe('Feature: 2d-editor', () => {
  it('Property 13: Validity counts errors only, and the cap is exact (Validates: Requirements 10.5, 12.1, 12.5)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          fc
            .tuple(arbPatchSetFor(ctx), fc.integer({ min: 0, max: MAX_OPERATIONS_PER_PATCH_SET }))
            .map(([patchSet, ghosts]) => ({ ctx, patchSet, ghosts })),
        ),
        ({ ctx, patchSet, ghosts }) => {
          // Exact cap: `ghosts` operations on unknown edges give exactly `ghosts` issues.
          const capped = validatePatchSet(
            {
              schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
              baseNetworkRevisionId: ctx.networkRevisionId,
              operations: Array.from({ length: ghosts }, (_, i) => ({
                opId: `op-g${String(i)}`,
                type: 'REVERSE_DIRECTION',
                edgeId: `ghost-${String(i)}`,
              })),
            },
            ctx,
          );
          expect(capped.issues.length).toBe(Math.min(ghosts, MAX_FIELD_ERRORS));
          expect(capped.truncated).toBe(ghosts > MAX_FIELD_ERRORS);
          expect(capped.valid).toBe(ghosts === 0);

          // Validity counts errors only; warnings are exactly one per direction operation.
          const result = validatePatchSet(patchSet, ctx);
          expect(result.issues.length).toBeLessThanOrEqual(MAX_FIELD_ERRORS);
          if (result.truncated) return;
          expect(result.valid).toBe(!result.issues.some((issue) => issue.severity === 'ERROR'));
          if (result.issues.some((issue) => EARLY_CODES.has(issue.code))) return;
          const warned = result.issues.filter((issue) => issue.severity === 'WARNING');
          expect(warned.every((issue) => issue.code === 'TRIPS_MAY_REROUTE')).toBe(true);
          const directionEdges = patchSet.operations
            .flatMap((op) =>
              op.type === 'REVERSE_DIRECTION' || op.type === 'SET_EDGE_DIRECTION'
                ? [op.edgeId]
                : [],
            )
            .sort();
          expect(warned.flatMap((issue) => issue.affectedIds).sort()).toEqual(directionEdges);
        },
      ),
    );
  });
});
