// Feature: 2d-editor, Property 10: Removing a route undoes its creation and marks base routes removed
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyEdit } from './edits.js';
import { newRouteId } from './ids.js';
import { serializePatchSet } from './serialize.js';
import { arbNetworkContext, arbPatchSetFor, counterOpIds } from './testing/index.js';

describe('Feature: 2d-editor', () => {
  it('Property 10: Removing a route undoes its creation and marks base routes removed (Validates: Requirements 4.7)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          fc
            .tuple(
              arbPatchSetFor(ctx),
              fc.infiniteStream(fc.double({ min: 0, max: 0.999999, noNaN: true })),
            )
            .map(([patchSet, stream]) => ({ ctx, patchSet, stream })),
        ),
        ({ ctx, patchSet, stream }) => {
          const ids = counterOpIds('r');
          const stops = [...ctx.stops.keys()];
          if (stops.length >= 2) {
            // A route that exists only in the patch set: create, then remove.
            const taken = new Set([
              ...ctx.baseTransitRoutes.keys(),
              ...patchSet.operations.map((op) => ('routeId' in op ? op.routeId : '')),
            ]);
            const iterator = stream[Symbol.iterator]();
            const routeId = newRouteId(taken, () => iterator.next().value as number);
            const created = applyEdit(
              ctx,
              patchSet,
              {
                kind: 'upsertRoute',
                route: { routeId, stopIds: [stops[0] ?? '', stops[1] ?? ''], headwayMinutes: 8 },
              },
              ids,
            );
            expect(created.ok && created.changed).toBe(true);
            if (!created.ok) return;
            const removed = applyEdit(ctx, created.patchSet, { kind: 'removeRoute', routeId }, ids);
            expect(removed.ok).toBe(true);
            if (!removed.ok) return;
            expect(serializePatchSet(removed.patchSet)).toBe(serializePatchSet(patchSet));
          }
          for (const routeId of ctx.baseTransitRoutes.keys()) {
            const removed = applyEdit(ctx, patchSet, { kind: 'removeRoute', routeId }, ids);
            expect(removed.ok).toBe(true);
            if (!removed.ok) continue;
            const forRoute = removed.patchSet.operations.filter(
              (op) => 'routeId' in op && op.routeId === routeId,
            );
            expect(forRoute).toHaveLength(1);
            expect(forRoute[0]?.type).toBe('REMOVE_TRANSIT_ROUTE');
          }
        },
      ),
    );
  });
});
