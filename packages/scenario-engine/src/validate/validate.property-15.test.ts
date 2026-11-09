// Feature: 2d-editor, Property 15: Dead-end detection equals a brute-force degree count
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validatePatchSet } from './index.js';
import { applySequence, arbEditSequence, arbNetworkContext } from '../testing/index.js';
import { referenceArcs, referenceDirections, vehicleDegrees } from '../testing/reference-model.js';

const EARLY_CODES = new Set([
  'VALIDATION_ERROR',
  'NETWORK_REVISION_MISMATCH',
  'UNKNOWN_REFERENCE',
  'INVALID_OPERATION_TARGET',
  'CONFLICTING_OPERATIONS',
]);

describe('Feature: 2d-editor', () => {
  it('Property 15: Dead-end detection equals a brute-force degree count (Validates: Requirements 10.4)', () => {
    let deadEndsSeen = 0;
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          arbEditSequence(ctx)
            .map((actions) =>
              actions.filter((a) => a.kind === 'setDirection' || a.kind === 'reverseDirection'),
            )
            .map((actions) => ({ ctx, patchSet: applySequence(ctx, actions) })),
        ),
        ({ ctx, patchSet }) => {
          const result = validatePatchSet(patchSet, ctx);
          fc.pre(!result.issues.some((issue) => EARLY_CODES.has(issue.code)));

          const baseDirections = referenceDirections(ctx, []);
          const effectiveDirections = referenceDirections(ctx, patchSet.operations);
          const before = vehicleDegrees(referenceArcs(ctx, baseDirections));
          const after = vehicleDegrees(referenceArcs(ctx, effectiveDirections));
          const expected: string[][] = [];
          for (const [junctionId, [inBefore, outBefore]] of before) {
            const [inAfter, outAfter] = after.get(junctionId) ?? [0, 0];
            if (inBefore === 0 || outBefore === 0 || (inAfter > 0 && outAfter > 0)) continue;
            const changed = [...effectiveDirections]
              .filter(([edgeId, direction]) => direction !== baseDirections.get(edgeId))
              .map(([edgeId]) => ctx.edges.get(edgeId))
              .filter(
                (info) =>
                  info !== undefined &&
                  (info.fromJunctionId === junctionId || info.toJunctionId === junctionId),
              )
              .map((info) => info?.edgeId ?? '')
              .sort();
            expected.push([junctionId, ...changed]);
          }
          const actual = result.issues
            .filter((issue) => issue.code === 'TOPOLOGY_DEAD_END')
            .map((issue) => [...issue.affectedIds]);
          const order = (a: string[], b: string[]): number =>
            JSON.stringify(a).localeCompare(JSON.stringify(b));
          expect(actual.sort(order)).toEqual(expected.sort(order));
          deadEndsSeen += expected.length;
        },
      ),
    );
    // The generator must reach the interesting case, or the property proves nothing.
    expect(deadEndsSeen).toBeGreaterThan(0);
  });
});
