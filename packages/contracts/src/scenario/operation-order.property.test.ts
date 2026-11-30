// Property 13 (design "Correctness Properties", RF-01 to RF-03,
// `operationTargetKey`; Requirements 4.8, 14.6, 25.2): Patch set acceptance does
// not depend on operation order. Two parts, both over `PatchSetSchema` and each
// `PlanningProposal` candidate through `parseContract`:
//
//   1. Order independence. For any valid patch set, every permutation of its
//      `operations` is also accepted, and the accepted value's operations are
//      that same permutation (acceptance is a property of the set of operations,
//      not their order). The same holds candidate-by-candidate for a valid
//      `PlanningProposal`: permuting one candidate's `operations` leaves the
//      proposal accepted.
//
//   2. Conflict regardless of position. For any valid patch set and any one of
//      its operations, appending a second operation that shares that operation's
//      `operationTargetKey` (the same `edgeId` for either direction type, the
//      same (`junctionId`, `phaseId`), or the same `routeId` for either transit
//      type) makes `parseContract('PatchSet', …)` fail with top code
//      `CONFLICTING_OPERATIONS` (4.8, 25.2). The conflicting operation is given a
//      fresh `opId`, so RF-01 (duplicate `opId`) cannot fire first and mask the
//      target conflict. The same duplication inside a `PlanningProposal`
//      candidate makes the proposal fail with `CONFLICTING_OPERATIONS` (14.6).
//
// The target-identity notion is re-derived here (`conflictPartner`) from the
// 25.1 rule, independently of `operationTargetKey`'s own `switch`: given an
// operation, it builds a second operation of a compatible type that shares the
// target but carries a distinct `opId`. That keeps the test from merely
// mirroring the implementation it checks.
//
// Generators reuse the package arbitraries (`patchSetArbitrary` and
// `planningProposalArbitrary`), so no run spends time on a payload rejected for
// shape alone, and the array/string caps of the corpus apply. Permutations are
// drawn with `shuffledSubarray` over the full index range, which yields the
// identity order and reorderings alike.
//
// Validates: Requirements 4.8, 14.6, 25.2

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';
import { patchSetArbitrary, planningProposalArbitrary } from '../testing/arbitraries.js';
import type { Operation } from './operations.js';
import { operationTargetKey } from './operation-target.js';

/**
 * A structural view of the `PlanningProposal` values `planningProposalArbitrary`
 * produces. The arbitrary builds its candidate operations through a helper typed
 * as `unknown[]`, so TypeScript cannot see the operation shape at the call site;
 * this view restores it for the test, matching what the generator actually
 * emits (see `planningProposalArbitrary` / `planningCandidateArbitrary`).
 */
interface ProposalCandidateView {
  readonly candidateId: string;
  readonly operations: readonly Operation[];
  readonly rationale: string;
  readonly assumptions: readonly string[];
  readonly validated: boolean;
}
interface ProposalView {
  readonly candidates: readonly ProposalCandidateView[];
  readonly [key: string]: unknown;
}

const typedProposalArbitrary: fc.Arbitrary<ProposalView> =
  planningProposalArbitrary as unknown as fc.Arbitrary<ProposalView>;

/** Reorders a list by a permutation of its indices drawn by fast-check. */
function permutationOf<T>(items: readonly T[]): fc.Arbitrary<T[]> {
  if (items.length <= 1) return fc.constant([...items]);
  const indices = Array.from({ length: items.length }, (_unused, i) => i);
  // A shuffled subarray of the full index range is a permutation of the indices.
  return fc
    .shuffledSubarray(indices, { minLength: items.length, maxLength: items.length })
    .map((order) =>
      order.map((i) => {
        const item = items[i];
        if (item === undefined) throw new Error('permutation index out of range');
        return item;
      }),
    );
}

/**
 * Builds a second operation that shares `op`'s target (25.1) but carries a
 * fresh, distinct `opId`, so appending it conflicts on the Operation_Target_Key
 * without first tripping the unique-`opId` rule RF-01. The target fields are
 * copied straight from `op`; a different compatible `type` is chosen where the
 * target group allows one, so the conflict is proven not to depend on the two
 * operations having identical `type`.
 */
function conflictPartner(op: Operation): Operation {
  const opId = `${op.opId}-dup`;
  switch (op.type) {
    case 'REVERSE_DIRECTION':
    case 'SET_EDGE_DIRECTION':
      // Same edge target; pick the sibling edge type to vary `type`.
      return { opId, type: 'SET_EDGE_DIRECTION', edgeId: op.edgeId, direction: 'TWO_WAY' };
    case 'SET_SIGNAL_PHASE':
      return {
        opId,
        type: 'SET_SIGNAL_PHASE',
        junctionId: op.junctionId,
        phaseId: op.phaseId,
        durationSeconds: 42,
      };
    case 'UPSERT_TRANSIT_ROUTE':
    case 'REMOVE_TRANSIT_ROUTE':
      // Same route target; pick the sibling transit type to vary `type`.
      return { opId, type: 'REMOVE_TRANSIT_ROUTE', routeId: op.routeId };
    case 'ADD_TRAFFIC_SIGNAL':
    case 'REMOVE_TRAFFIC_SIGNAL':
      // Same junction signal target; pick the sibling signal type to vary `type`.
      return { opId, type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: op.junctionId };
  }
}

/** A valid patch set whose `operations` list is non-empty, so a conflict can be injected. */
const nonEmptyPatchSetArbitrary = patchSetArbitrary.filter((ps) => ps.operations.length > 0);

/** A valid proposal with at least one candidate carrying at least one operation. */
const proposalWithOperationArbitrary = typedProposalArbitrary.filter((p) =>
  p.candidates.some((c) => c.operations.length > 0),
);

describe('Feature: data-contracts', () => {
  it('Property 13: Patch set acceptance does not depend on operation order (Validates: Requirements 4.8, 14.6, 25.2)', () => {
    // Part 1a: every permutation of a valid patch set's operations is accepted,
    // and the accepted operations equal that permutation.
    fc.assert(
      fc.property(
        patchSetArbitrary.chain((patchSet) =>
          permutationOf(patchSet.operations).map((operations) => ({ ...patchSet, operations })),
        ),
        (permuted) => {
          const result = parseContract('PatchSet', permuted);
          expect(result.ok).toBe(true);
          if (result.ok) {
            expect(result.value.operations).toEqual(permuted.operations);
          }
        },
      ),
    );

    // Part 1b: permuting one candidate's operations leaves the proposal accepted.
    fc.assert(
      fc.property(
        typedProposalArbitrary.chain((proposal) => {
          const count = proposal.candidates.length;
          return fc.integer({ min: 0, max: count - 1 }).chain((targetIndex) => {
            const candidate = proposal.candidates[targetIndex];
            if (candidate === undefined) throw new Error('candidate index out of range');
            return permutationOf(candidate.operations).map((operations) => ({
              ...proposal,
              candidates: proposal.candidates.map((c, i) =>
                i === targetIndex ? { ...c, operations } : c,
              ),
            }));
          });
        }),
        (permuted) => {
          const result = parseContract('PlanningProposal', permuted);
          expect(result.ok).toBe(true);
        },
      ),
    );

    // Part 2a: appending an operation that shares a target key makes the patch
    // set fail with CONFLICTING_OPERATIONS, wherever the duplicate is inserted.
    fc.assert(
      fc.property(
        nonEmptyPatchSetArbitrary.chain((patchSet) => {
          const n = patchSet.operations.length;
          return fc
            .tuple(fc.integer({ min: 0, max: n - 1 }), fc.integer({ min: 0, max: n }))
            .map(([pickIndex, insertIndex]) => {
              const picked = patchSet.operations[pickIndex] as Operation;
              const partner = conflictPartner(picked);
              const operations = [...(patchSet.operations as Operation[])];
              operations.splice(insertIndex, 0, partner);
              // Sanity: the injected op truly shares the picked op's target key.
              expect(operationTargetKey(partner)).toBe(operationTargetKey(picked));
              return { ...patchSet, operations };
            });
        }),
        (conflicting) => {
          const result = parseContract('PatchSet', conflicting);
          expect(result.ok).toBe(false);
          if (!result.ok) {
            expect(result.issues.code).toBe('CONFLICTING_OPERATIONS');
          }
        },
      ),
    );

    // Part 2b: the same duplication inside a proposal candidate makes the whole
    // proposal fail with CONFLICTING_OPERATIONS (14.6).
    fc.assert(
      fc.property(
        proposalWithOperationArbitrary.chain((proposal) => {
          const candidateIndices = proposal.candidates
            .map((c, i) => (c.operations.length > 0 ? i : -1))
            .filter((i) => i >= 0);
          return fc.constantFrom(...candidateIndices).chain((candidateIndex) => {
            const candidate = proposal.candidates[candidateIndex];
            if (candidate === undefined) throw new Error('candidate index out of range');
            const ops = candidate.operations;
            return fc.integer({ min: 0, max: ops.length - 1 }).map((pickIndex) => {
              const picked = ops[pickIndex];
              if (picked === undefined) throw new Error('operation index out of range');
              const partner = conflictPartner(picked);
              const operations = [...ops, partner];
              return {
                ...proposal,
                candidates: proposal.candidates.map((c, i) =>
                  i === candidateIndex ? { ...c, operations } : c,
                ),
              };
            });
          });
        }),
        (conflicting) => {
          const result = parseContract('PlanningProposal', conflicting);
          expect(result.ok).toBe(false);
          if (!result.ok) {
            expect(result.issues.code).toBe('CONFLICTING_OPERATIONS');
          }
        },
      ),
    );
  });
});
