// Feature: 2d-editor, Property 1: Edit sequences produce normalized, schema-valid patch sets
import { canonicalJson, operationTargetKey, parseContract } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyEdit } from './edits.js';
import { applyPatchSet } from './effective-network.js';
import type { Direction } from './network-context.js';
import { normalizePatchSet } from './serialize.js';
import { validatePatchSet } from './validate/index.js';
import {
  arbEditSequence,
  arbNetworkContext,
  counterOpIds,
  emptyPatchSetFor,
} from './testing/index.js';

function opposite(direction: Direction): Direction {
  return direction === 'ONE_WAY_FORWARD' ? 'ONE_WAY_REVERSE' : 'ONE_WAY_FORWARD';
}

describe('Feature: 2d-editor', () => {
  it('Property 1: Edit sequences produce normalized, schema-valid patch sets (Validates: Requirements 2.1, 2.2, 2.4, 2.5, 3.2, 3.5, 9.8)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          arbEditSequence(ctx).map((actions) => ({ ctx, actions })),
        ),
        ({ ctx, actions }) => {
          const ids = counterOpIds();
          let current = emptyPatchSetFor(ctx);
          // Model: the last value the sequence chose for each target.
          const direction = new Map<string, Direction>();
          const phase = new Map<string, number>();
          const signalized = new Map<string, boolean>();
          for (const info of ctx.edges.values()) {
            if (info.canonicalEdgeId === info.edgeId)
              direction.set(info.edgeId, info.baseDirection);
          }
          for (const j of ctx.junctions.values()) {
            for (const p of j.phases)
              phase.set(`${j.junctionId}\u0000${p.phaseId}`, p.durationSeconds);
          }
          for (const action of actions) {
            const result = applyEdit(ctx, current, action, ids);
            if (!result.ok) continue;
            current = result.patchSet;
            if (action.kind === 'setDirection') direction.set(action.edgeId, action.direction);
            if (action.kind === 'reverseDirection') {
              direction.set(action.edgeId, opposite(direction.get(action.edgeId) ?? 'TWO_WAY'));
            }
            if (action.kind === 'removeSignal') {
              // A removal drops the junction's phase edits and its phases.
              for (const key of [...phase.keys()]) {
                if (key.startsWith(`${action.junctionId}\u0000`)) phase.delete(key);
              }
              signalized.set(action.junctionId, false);
            }
            if (action.kind === 'addSignal') {
              signalized.set(action.junctionId, true);
              // Cancelling a removal returns the base phases.
              for (const p of ctx.junctions.get(action.junctionId)?.phases ?? []) {
                phase.set(`${action.junctionId}\u0000${p.phaseId}`, p.durationSeconds);
              }
            }
            if (action.kind === 'setSignalPhase') {
              phase.set(`${action.junctionId}\u0000${action.phaseId}`, action.durationSeconds);
            }
          }

          expect(parseContract('PatchSet', current).ok).toBe(true);
          expect(current).toEqual(normalizePatchSet(current));
          const keys = current.operations.map((op) => operationTargetKey(op));
          expect(new Set(keys).size).toBe(keys.length);

          for (const op of current.operations) {
            if (op.type === 'SET_EDGE_DIRECTION') {
              expect(op.direction).not.toBe(ctx.edges.get(op.edgeId)?.baseDirection);
            }
            if (op.type === 'REVERSE_DIRECTION') {
              expect(ctx.edges.get(op.edgeId)?.baseDirection).toBe('ONE_WAY_FORWARD');
            }
            if (op.type === 'SET_SIGNAL_PHASE') {
              const base = ctx.junctions
                .get(op.junctionId)
                ?.phases.find((p) => p.phaseId === op.phaseId);
              expect(op.durationSeconds).not.toBe(base?.durationSeconds);
            }
            if (op.type === 'ADD_TRAFFIC_SIGNAL') {
              expect(ctx.junctions.get(op.junctionId)?.signalized).toBe(false);
            }
            if (op.type === 'REMOVE_TRAFFIC_SIGNAL') {
              expect(ctx.junctions.get(op.junctionId)?.signalized).toBe(true);
              // No phase edit survives next to a removal.
              expect(
                current.operations.some(
                  (other) =>
                    other.type === 'SET_SIGNAL_PHASE' && other.junctionId === op.junctionId,
                ),
              ).toBe(false);
            }
            if (op.type === 'UPSERT_TRANSIT_ROUTE') {
              const base = ctx.baseTransitRoutes.get(op.routeId);
              if (base !== undefined) {
                expect(canonicalJson({ n: op.name, s: op.stopIds, h: op.headwayMinutes })).not.toBe(
                  canonicalJson({ n: base.name, s: base.stopIds, h: base.headwayMinutes }),
                );
              }
            }
          }

          for (const issue of validatePatchSet(current, ctx).issues) {
            if (issue.code !== 'INVALID_OPERATION_TARGET') continue;
            // Only the 10.10 case: a lone edge set to TWO_WAY while a non-twin -E exists.
            const [edgeId, decoy] = issue.affectedIds;
            expect(issue.affectedIds).toHaveLength(2);
            expect(decoy).toBe(`-${edgeId ?? ''}`);
            expect(ctx.edges.get(edgeId ?? '')?.twinEdgeId).toBeNull();
          }

          const effective = applyPatchSet(ctx, current);
          for (const [edgeId, expected] of direction) {
            expect(effective.direction.get(edgeId)).toBe(expected);
          }
          for (const [junctionId, expected] of signalized) {
            expect(effective.signalized.has(junctionId)).toBe(expected);
          }
          for (const [key, expected] of phase) {
            const [junctionId = '', phaseId = ''] = key.split('\u0000');
            expect(effective.phaseDurations.get(junctionId)?.get(phaseId)).toBe(expected);
          }
        },
      ),
    );
  });
});
