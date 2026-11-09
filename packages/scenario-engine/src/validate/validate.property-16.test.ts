// Feature: 2d-editor, Property 16: Transit routability equals a reference path search
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validatePatchSet } from './index.js';
import { applySequence, arbEditSequence, arbNetworkContext } from '../testing/index.js';
import {
  referenceArcs,
  referenceDirections,
  referenceRoutable,
  referenceRoutes,
} from '../testing/reference-model.js';

const EARLY_CODES = new Set([
  'VALIDATION_ERROR',
  'NETWORK_REVISION_MISMATCH',
  'UNKNOWN_REFERENCE',
  'INVALID_OPERATION_TARGET',
  'CONFLICTING_OPERATIONS',
]);

describe('Feature: 2d-editor', () => {
  it('Property 16: Transit routability equals a reference path search (Validates: Requirements 4.8, 4.9)', () => {
    let unroutableSeen = 0;
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          arbEditSequence(ctx)
            .map((actions) => actions.filter((a) => a.kind !== 'setSignalPhase'))
            .map((actions) => ({ ctx, patchSet: applySequence(ctx, actions) })),
        ),
        ({ ctx, patchSet }) => {
          const result = validatePatchSet(patchSet, ctx);
          fc.pre(!result.issues.some((issue) => EARLY_CODES.has(issue.code)));

          const baseArcs = referenceArcs(ctx, referenceDirections(ctx, []));
          const effectiveArcs = referenceArcs(ctx, referenceDirections(ctx, patchSet.operations));
          const upserts = new Map(
            patchSet.operations.flatMap((op) =>
              op.type === 'UPSERT_TRANSIT_ROUTE' ? [[op.routeId, op.opId] as const] : [],
            ),
          );
          const hasDirectionOperation = patchSet.operations.some(
            (op) => op.type === 'REVERSE_DIRECTION' || op.type === 'SET_EDGE_DIRECTION',
          );
          const expected: string[] = [];
          for (const route of referenceRoutes(ctx, patchSet)) {
            const upserted = upserts.has(route.routeId);
            if (!upserted && !hasDirectionOperation) continue;
            for (let i = 0; i + 1 < route.stopIds.length; i += 1) {
              const from = route.stopIds[i] ?? '';
              const to = route.stopIds[i + 1] ?? '';
              const fromEdge = ctx.stops.get(from)?.edgeId ?? '';
              const toEdge = ctx.stops.get(to)?.edgeId ?? '';
              if (referenceRoutable(effectiveArcs, fromEdge, toEdge)) continue;
              if (!upserted && !referenceRoutable(baseArcs, fromEdge, toEdge)) continue;
              expected.push(
                JSON.stringify([route.routeId, from, to, upserts.get(route.routeId) ?? null]),
              );
            }
          }
          const actual = result.issues
            .filter((issue) => issue.code === 'TRANSIT_ROUTE_UNROUTABLE')
            .map((issue) => JSON.stringify([...issue.affectedIds, issue.opId ?? null]));
          expect(actual.sort()).toEqual(expected.sort());
          unroutableSeen += expected.length;
        },
      ),
    );
    expect(unroutableSeen).toBeGreaterThan(0);
  });
});
