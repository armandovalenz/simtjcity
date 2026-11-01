// Property 45 (design "Correctness Properties"; Requirement 25.7): Merging is
// idempotent and an empty candidate changes nothing. For any valid source
// operation list and valid candidate operation list:
//
//   - `mergeCandidateOperations(mergeCandidateOperations(s, c), c)` equals
//     `mergeCandidateOperations(s, c)` — merging the same candidate a second
//     time returns the first merge result, element by element and by reference
//     (idempotence on the candidate);
//   - `mergeCandidateOperations(s, [])` equals `s` element by element — an empty
//     candidate is a no-op, returning the same source objects in the same order.
//
// The generators are the same as Property 43's candidate-merge test (task 9.8):
// operation targets are drawn from a small shared pool so a source operation and
// a candidate operation collide on an Operation_Target_Key often, while each
// list draws a *unique subset* of the pool so its own keys are pairwise distinct
// (RF-02 on its own). `opId`s carry a per-list prefix so every operation object
// is globally unique, letting the test assert object identity (`===`) rather
// than value equality, and so a replaced source operation is distinguishable
// from the candidate that replaces it. Key-irrelevant fields (`direction`,
// `durationSeconds`, `stopIds`, `headwayMinutes`) are drawn independently, so the
// property holds regardless of them.
//
// Validates: Requirements 25.7

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Operation } from './operations.js';
import { mergeCandidateOperations } from './operation-target.js';

// A shared pool of distinct Operation_Target_Keys, one builder per target. Each
// entry builds an operation for that exact target; `opId` and the key-irrelevant
// fields are filled in by the generator. Drawing both lists from this one pool
// means a source target and a candidate target collide often, while selecting a
// unique subset per list keeps each list's keys pairwise distinct (RF-02).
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

/** Asserts two operation lists are equal element by element and by reference. */
function expectSameListByReference(actual: Operation[], expected: readonly Operation[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((op, i) => {
    // Identity, not value: each element is the very object that was passed in,
    // unchanged (25.4), in the same order.
    expect(op).toBe(expected[i]);
  });
}

describe('Feature: data-contracts', () => {
  it('Property 45: Merging is idempotent and an empty candidate changes nothing (Validates: Requirements 25.7)', () => {
    fc.assert(
      fc.property(listPairArbitrary, ({ source, candidate }) => {
        // Idempotence on the candidate: merging the same candidate into the
        // result of a first merge returns that first result, element by element
        // and by reference. The second merge drops the source operations whose
        // target is shared with the candidate (already dropped in `once`) and
        // re-appends the same candidate objects already present.
        const once = mergeCandidateOperations(source, candidate);
        const twice = mergeCandidateOperations(once, candidate);
        expectSameListByReference(twice, once);

        // An empty candidate is a no-op: it returns the source operations
        // unchanged, in the same order, as the same objects. (A new array is
        // returned, but it references the same elements.)
        const withEmpty = mergeCandidateOperations(source, []);
        expectSameListByReference(withEmpty, source);
      }),
    );
  });
});
