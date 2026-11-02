// Property 43 (design "Correctness Properties", RF-02; Requirements 25.3, 25.4,
// 25.6): Merging a candidate keeps every candidate operation and replaces only
// shared targets. For any valid source operation list and valid candidate
// operation list (each passing RF-01 and RF-02 on its own, with targets drawn
// from a shared pool), `mergeCandidateOperations(source, candidate)`:
//
//   - equals the reference result: the source operations whose
//     `operationTargetKey` is absent from the candidate keys, in source order,
//     followed by every candidate operation in candidate order (25.3);
//   - contains each operation by reference, unchanged, including its `opId`
//     (25.4);
//   - has pairwise distinct `operationTargetKey` values (25.6);
//   - contains a source operation exactly when its key is absent from the
//     candidate keys (25.6).
//
// The generator draws operation targets (`edgeId`, (`junctionId`, `phaseId`),
// `routeId`) from small shared pools so that a source operation and a candidate
// operation collide on an Operation_Target_Key often. Each operation is given a
// unique `opId` so that "same object by reference" can be asserted by identity
// (`===`) rather than by value, and so a replaced source operation is
// distinguishable from the candidate operation that replaces it. Operation
// fields that do not contribute to the key (`opId`, `direction`,
// `durationSeconds`, `stopIds`, `headwayMinutes`) are drawn independently, so the
// property holds regardless of them.
//
// Validates: Requirements 25.3, 25.4, 25.6

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Operation } from './operations.js';
import { mergeCandidateOperations, operationTargetKey } from './operation-target.js';

// A shared pool of distinct Operation_Target_Keys. Each entry builds an
// operation for that exact target; `opId` and the key-irrelevant fields are
// filled in by the generator. Drawing both lists from this one pool means a
// source target and a candidate target collide often, while selecting a *unique
// subset* per list keeps each list's keys pairwise distinct (RF-02 on its own).
type TargetBuilder = (opId: string) => fc.Arbitrary<Operation>;

const directionFields = {
  direction: fc.constantFrom('ONE_WAY_FORWARD' as const, 'ONE_WAY_REVERSE' as const, 'TWO_WAY' as const),
};
const stopsField = fc.uniqueArray(fc.constantFrom('s1', 's2', 's3', 's4'), {
  minLength: 2,
  maxLength: 4,
});

/** The distinct target pool: one builder per Operation_Target_Key. */
const TARGET_POOL: readonly TargetBuilder[] = [
  // edge targets (REVERSE_DIRECTION and SET_EDGE_DIRECTION share the `edge` key).
  (opId) => fc.constant({ opId, type: 'REVERSE_DIRECTION', edgeId: 'e1' } as const),
  (opId) =>
    fc.record({
      ...directionFields,
      opId: fc.constant(opId),
      type: fc.constant('SET_EDGE_DIRECTION' as const),
      edgeId: fc.constant('e2'),
    }),
  (opId) =>
    fc.record({
      ...directionFields,
      opId: fc.constant(opId),
      type: fc.constant('SET_EDGE_DIRECTION' as const),
      edgeId: fc.constant('e3'),
    }),
  // signal targets, keyed by (junctionId, phaseId).
  (opId) =>
    fc.record({
      opId: fc.constant(opId),
      type: fc.constant('SET_SIGNAL_PHASE' as const),
      junctionId: fc.constant('j1'),
      phaseId: fc.constant('p0'),
      durationSeconds: fc.integer({ min: 1, max: 300 }),
    }),
  (opId) =>
    fc.record({
      opId: fc.constant(opId),
      type: fc.constant('SET_SIGNAL_PHASE' as const),
      junctionId: fc.constant('j1'),
      phaseId: fc.constant('p1'),
      durationSeconds: fc.integer({ min: 1, max: 300 }),
    }),
  (opId) =>
    fc.record({
      opId: fc.constant(opId),
      type: fc.constant('SET_SIGNAL_PHASE' as const),
      junctionId: fc.constant('j2'),
      phaseId: fc.constant('p0'),
      durationSeconds: fc.integer({ min: 1, max: 300 }),
    }),
  // route targets (UPSERT_TRANSIT_ROUTE and REMOVE_TRANSIT_ROUTE share `route`).
  (opId) =>
    stopsField.map(
      (stopIds): Operation => ({
        opId,
        type: 'UPSERT_TRANSIT_ROUTE',
        routeId: 'r1',
        mode: 'BUS',
        stopIds,
        headwayMinutes: 10,
      }),
    ),
  (opId) => fc.constant({ opId, type: 'REMOVE_TRANSIT_ROUTE', routeId: 'r2' } as const),
] as const;

/**
 * An operation list drawn from a unique subset of the shared target pool, so its
 * Operation_Target_Keys are pairwise distinct (each list passes RF-02 on its
 * own). `opId`s carry the given prefix so they stay globally unique across the
 * two lists; that lets the test assert object identity and tell a replaced
 * source operation apart from the candidate that replaces it.
 */
function operationListArbitrary(prefix: string): fc.Arbitrary<Operation[]> {
  const indices = Array.from({ length: TARGET_POOL.length }, (_unused, i) => i);
  return fc
    .uniqueArray(fc.constantFrom(...indices), { maxLength: TARGET_POOL.length })
    .chain((chosen): fc.Arbitrary<Operation[]> => {
      if (chosen.length === 0) return fc.constant([]);
      const builders = chosen.map((targetIndex, position) => {
        const build = TARGET_POOL[targetIndex];
        if (build === undefined) throw new Error('target index out of range');
        return build(`op-${prefix}${String(position)}`);
      });
      return fc.tuple(...builders);
    });
}

/** A pair of lists, each with distinct keys, drawn from one shared target pool. */
const listPairArbitrary: fc.Arbitrary<{ source: Operation[]; candidate: Operation[] }> = fc.record({
  source: operationListArbitrary('s'),
  candidate: operationListArbitrary('c'),
});

describe('Feature: data-contracts', () => {
  it('Property 43: Merging a candidate keeps every candidate operation and replaces only shared targets (Validates: Requirements 25.3, 25.4, 25.6)', () => {
    fc.assert(
      fc.property(listPairArbitrary, ({ source, candidate }) => {
        const result = mergeCandidateOperations(source, candidate);

        const candidateKeys = new Set(candidate.map(operationTargetKey));

        // 25.3: reference result — kept source operations in source order,
        // followed by every candidate operation in candidate order.
        const reference = [
          ...source.filter((op) => !candidateKeys.has(operationTargetKey(op))),
          ...candidate,
        ];
        expect(result).toHaveLength(reference.length);
        result.forEach((op, i) => {
          // Identity, not value: each element is the very object that was passed
          // in, unchanged (25.4).
          expect(op).toBe(reference[i]);
        });

        // 25.4: every candidate operation appears in the result by reference,
        // unchanged, including its `opId`.
        for (const op of candidate) {
          expect(result).toContain(op);
          expect(result.find((r) => r === op)?.opId).toBe(op.opId);
        }

        // 25.6: pairwise distinct Operation_Target_Keys in the result.
        const resultKeys = result.map(operationTargetKey);
        expect(new Set(resultKeys).size).toBe(resultKeys.length);

        // 25.6: a source operation is present exactly when its key is absent
        // from the candidate keys; otherwise it is replaced (and so dropped).
        for (const op of source) {
          const keyShared = candidateKeys.has(operationTargetKey(op));
          expect(result.includes(op)).toBe(!keyShared);
        }
      }),
    );
  });
});
