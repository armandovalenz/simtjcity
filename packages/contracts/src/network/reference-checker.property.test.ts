// Property 9 (design "Correctness Properties"; Requirements 3.3, 3.4, 3.5):
// The Reference_Checker reports exactly the unresolved targets.
//
// `checkPatchSetReferences(patchSet, index)` resolves every operation target of
// a schema-valid patch set against one network revision's `NetworkIdIndex` and
// returns the exact list of reference errors:
//
//   - On a revision mismatch (`baseNetworkRevisionId != index.networkRevisionId`)
//     it returns exactly one `NETWORK_REVISION_MISMATCH` carrying `expected` (the
//     index's revision) and `actual` (the patch set's base revision), and NO
//     per-operation results (3.3).
//   - Otherwise it walks the operations in order and, within an operation, in the
//     field order fixed by the source, emitting one `UNKNOWN_REFERENCE`
//     (`opId`, `path`, `unresolvedId`) per unresolved target (3.4).
//   - When every target resolves, the list is empty (3.5).
//
// The test builds a `NetworkIdIndex` and a `PatchSet` from a single composed
// arbitrary whose operations reference IDs that are, about half the time, drawn
// from the index pool (so they resolve) and otherwise freshly generated (so they
// are unresolved). Every operation type therefore produces both resolved and
// unresolved cases, and a weighted branch flips the base revision so the
// mismatch path (3.3) is exercised too.
//
// The checker's output is asserted equal to the output of an INDEPENDENT
// reference implementation written in this file. That reference re-derives the
// resolution rules from Requirement 3 and the documented field order; it does
// not import or call any part of `reference-checker.ts`, so the test
// cross-checks the checker instead of restating it.
//
// Resolution rules re-derived here (one target per field, in field order):
//   - REVERSE_DIRECTION / SET_EDGE_DIRECTION: `edgeId` in `edgeIds`.
//   - SET_SIGNAL_PHASE: `junctionId` among the signalized junctions first; the
//     `phaseId` is checked only when the junction resolves, against that
//     junction's `phaseIds`. A junction with no signal program is unresolved and
//     its phase is NOT checked (there is no phase list to check against).
//   - UPSERT_TRANSIT_ROUTE: each `stopIds[k]` in `transitStopIds`, in order;
//     `routeId` is never resolved (an upsert may create it).
//   - REMOVE_TRANSIT_ROUTE: `routeId` in `transitRouteIds`.
//
// Inputs stay within schema bounds (valid `net-`/`op-` IDs, SUMO IDs, 2+ unique
// stop IDs per route, durations/headways in range). Every generated index and
// patch set is additionally asserted schema-valid through `parseContract`, so
// the property exercises the checker on exactly the documents it is specified
// against — not on shapes the `PatchSet`/`NetworkIdIndex` schemas would reject.
//
// Validates: Requirements 3.3, 3.4, 3.5

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPatchSetReferences, type ReferenceError } from './reference-checker.js';
import type { NetworkIdIndex } from './network-revision.js';
import type { Operation } from '../scenario/operations.js';
import type { PatchSet } from '../scenario/patch-set.js';
import { parseContract } from '../validate.js';

// --- ID alphabets ----------------------------------------------------------

const LOWER_DIGIT = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('');
const SUMO_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789_'.split('');

/** A SUMO-ID-shaped token drawn from a small alphabet so collisions are common. */
const sumoIdArbitrary: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...SUMO_ALPHABET),
  minLength: 1,
  maxLength: 6,
});

/** An `op-` prefixed opId: `op-[a-z0-9][a-z0-9-]{0,47}`. */
const opIdArbitrary: fc.Arbitrary<string> = fc
  .string({ unit: fc.constantFrom(...LOWER_DIGIT), minLength: 1, maxLength: 10 })
  .map((s) => `op-${s}`);

/** A `net-` prefixed network revision id. */
const netIdArbitrary: fc.Arbitrary<string> = fc
  .string({ unit: fc.constantFrom(...LOWER_DIGIT), minLength: 1, maxLength: 10 })
  .map((s) => `net-${s}`);

// --- Index pool ------------------------------------------------------------

/** The IDs the index names, per category. */
interface IndexPool {
  networkRevisionId: string;
  edgeIds: string[];
  signals: { junctionId: string; phaseIds: string[] }[];
  transitStopIds: string[];
  transitRouteIds: string[];
}

const uniqueSumoIds = (maxLength: number): fc.Arbitrary<string[]> =>
  fc.uniqueArray(sumoIdArbitrary, { minLength: 0, maxLength });

const indexPoolArbitrary: fc.Arbitrary<IndexPool> = fc.record({
  networkRevisionId: netIdArbitrary,
  edgeIds: uniqueSumoIds(6),
  signals: fc.uniqueArray(
    fc.record({
      junctionId: sumoIdArbitrary,
      phaseIds: fc.uniqueArray(sumoIdArbitrary, { minLength: 0, maxLength: 4 }),
    }),
    { selector: (s) => s.junctionId, minLength: 0, maxLength: 5 },
  ),
  transitStopIds: uniqueSumoIds(6),
  transitRouteIds: uniqueSumoIds(5),
});

/**
 * Draws a SUMO ID from `pool` about half the time (so it resolves) and a fresh
 * one otherwise (so it is unresolved). When the pool is empty every draw is
 * fresh — the all-unresolved case.
 */
function idMaybeFrom(pool: readonly string[]): fc.Arbitrary<string> {
  if (pool.length === 0) return sumoIdArbitrary;
  return fc.oneof(fc.constantFrom(...pool), sumoIdArbitrary);
}

/** One operation whose targets mix existing and missing IDs from the pool. */
function operationArbitrary(pool: IndexPool): fc.Arbitrary<Operation> {
  const junctionIds = pool.signals.map((s) => s.junctionId);
  const phaseIds = pool.signals.flatMap((s) => s.phaseIds);

  const reverse = fc.record({
    opId: opIdArbitrary,
    type: fc.constant('REVERSE_DIRECTION' as const),
    edgeId: idMaybeFrom(pool.edgeIds),
  });

  const setEdge = fc.record({
    opId: opIdArbitrary,
    type: fc.constant('SET_EDGE_DIRECTION' as const),
    edgeId: idMaybeFrom(pool.edgeIds),
    direction: fc.constantFrom(
      'ONE_WAY_FORWARD' as const,
      'ONE_WAY_REVERSE' as const,
      'TWO_WAY' as const,
    ),
  });

  const setSignal = fc.record({
    opId: opIdArbitrary,
    type: fc.constant('SET_SIGNAL_PHASE' as const),
    junctionId: idMaybeFrom(junctionIds),
    phaseId: idMaybeFrom(phaseIds),
    durationSeconds: fc.integer({ min: 1, max: 300 }),
  });

  const upsert = fc.record({
    opId: opIdArbitrary,
    type: fc.constant('UPSERT_TRANSIT_ROUTE' as const),
    routeId: idMaybeFrom(pool.transitRouteIds),
    mode: fc.constant('BUS' as const),
    stopIds: fc.uniqueArray(idMaybeFrom(pool.transitStopIds), { minLength: 2, maxLength: 6 }),
    headwayMinutes: fc.integer({ min: 1, max: 120 }),
  });

  const remove = fc.record({
    opId: opIdArbitrary,
    type: fc.constant('REMOVE_TRANSIT_ROUTE' as const),
    routeId: idMaybeFrom(pool.transitRouteIds),
  });

  return fc.oneof(reverse, setEdge, setSignal, upsert, remove);
}

/** The whole generated case: index pool, operations, and the base revision. */
interface Case {
  pool: IndexPool;
  operations: Operation[];
  baseNetworkRevisionId: string;
  matchRevision: boolean;
}

/**
 * Composes the full case from the pool so operations can reference pool IDs.
 * `opId` uniqueness across operations is enforced so the generated `PatchSet` is
 * accepted by RF-01 (the Reference_Checker itself does not care, but the
 * parseContract sanity assertion does). Operation-target uniqueness (RF-02) is
 * likewise enforced by building at most one operation per target key.
 */
const caseArbitrary: fc.Arbitrary<Case> = indexPoolArbitrary.chain((pool) =>
  fc
    .record({
      pool: fc.constant(pool),
      operations: fc.array(operationArbitrary(pool), { minLength: 0, maxLength: 8 }),
      // ~20% of cases target a different revision, exercising the mismatch branch.
      matchRevision: fc.oneof(
        { weight: 4, arbitrary: fc.constant(true) },
        { weight: 1, arbitrary: fc.constant(false) },
      ),
      otherNetId: netIdArbitrary,
    })
    .map(({ operations, matchRevision, otherNetId }) => {
      // De-duplicate opIds and target keys so the document passes PatchSet's RF-01
      // and RF-02 refinements; the checker's behaviour does not depend on this,
      // but it lets the parseContract sanity check pass.
      const dedupedOps = dedupeOperations(operations);
      const baseNetworkRevisionId = matchRevision
        ? pool.networkRevisionId
        : otherNetId === pool.networkRevisionId
          ? `${otherNetId}-x`
          : otherNetId;
      return { pool, operations: dedupedOps, baseNetworkRevisionId, matchRevision };
    }),
);

/** The Operation_Target_Key, re-derived locally (RF-02 semantics). */
function targetKey(op: Operation): string {
  switch (op.type) {
    case 'REVERSE_DIRECTION':
    case 'SET_EDGE_DIRECTION':
      return `edge:${op.edgeId}`;
    case 'SET_SIGNAL_PHASE':
      return `signal:${op.junctionId}:${op.phaseId}`;
    case 'UPSERT_TRANSIT_ROUTE':
    case 'REMOVE_TRANSIT_ROUTE':
      return `route:${op.routeId}`;
    case 'ADD_TRAFFIC_SIGNAL':
    case 'REMOVE_TRAFFIC_SIGNAL':
      return `signalProgram:${op.junctionId}`;
  }
}

/** Keeps the first operation per opId and per target key, preserving order. */
function dedupeOperations(operations: readonly Operation[]): Operation[] {
  const seenOpIds = new Set<string>();
  const seenTargets = new Set<string>();
  const kept: Operation[] = [];
  for (const op of operations) {
    const key = targetKey(op);
    if (seenOpIds.has(op.opId) || seenTargets.has(key)) continue;
    seenOpIds.add(op.opId);
    seenTargets.add(key);
    kept.push(op);
  }
  return kept;
}

/** Builds the `NetworkIdIndex` document from a pool. */
function buildIndex(pool: IndexPool): NetworkIdIndex {
  return {
    schemaVersion: '1.0.0',
    networkRevisionId: pool.networkRevisionId,
    edgeIds: pool.edgeIds,
    junctionIds: pool.signals.map((s) => s.junctionId),
    signalizedJunctionIds: pool.signals,
    transitStopIds: pool.transitStopIds,
    transitRouteIds: pool.transitRouteIds,
  };
}

// --- Independent reference implementation -----------------------------------
//
// Re-derives Requirement 3; imports no checker logic.

function referencePointer(index: number, ...segments: (string | number)[]): string {
  return `/${['operations', index, ...segments].map(String).join('/')}`;
}

function referenceCheck(patchSet: PatchSet, index: NetworkIdIndex): ReferenceError[] {
  if (patchSet.baseNetworkRevisionId !== index.networkRevisionId) {
    return [
      {
        code: 'NETWORK_REVISION_MISMATCH',
        expected: index.networkRevisionId,
        actual: patchSet.baseNetworkRevisionId,
      },
    ];
  }

  const edgeIds = new Set(index.edgeIds);
  const phasesByJunction = new Map<string, Set<string>>(
    index.signalizedJunctionIds.map((s) => [s.junctionId, new Set(s.phaseIds)]),
  );
  const stopIds = new Set(index.transitStopIds);
  const routeIds = new Set(index.transitRouteIds);
  const junctionIdSet = new Set(index.junctionIds);

  const errors: ReferenceError[] = [];
  patchSet.operations.forEach((op, i) => {
    switch (op.type) {
      case 'REVERSE_DIRECTION':
      case 'SET_EDGE_DIRECTION': {
        if (!edgeIds.has(op.edgeId)) {
          errors.push({
            code: 'UNKNOWN_REFERENCE',
            opId: op.opId,
            path: referencePointer(i, 'edgeId'),
            unresolvedId: op.edgeId,
          });
        }
        break;
      }
      case 'SET_SIGNAL_PHASE': {
        const phases = phasesByJunction.get(op.junctionId);
        if (phases === undefined) {
          errors.push({
            code: 'UNKNOWN_REFERENCE',
            opId: op.opId,
            path: referencePointer(i, 'junctionId'),
            unresolvedId: op.junctionId,
          });
          break;
        }
        if (!phases.has(op.phaseId)) {
          errors.push({
            code: 'UNKNOWN_REFERENCE',
            opId: op.opId,
            path: referencePointer(i, 'phaseId'),
            unresolvedId: op.phaseId,
          });
        }
        break;
      }
      case 'UPSERT_TRANSIT_ROUTE': {
        op.stopIds.forEach((stopId, k) => {
          if (!stopIds.has(stopId)) {
            errors.push({
              code: 'UNKNOWN_REFERENCE',
              opId: op.opId,
              path: referencePointer(i, 'stopIds', k),
              unresolvedId: stopId,
            });
          }
        });
        break;
      }
      case 'REMOVE_TRANSIT_ROUTE': {
        if (!routeIds.has(op.routeId)) {
          errors.push({
            code: 'UNKNOWN_REFERENCE',
            opId: op.opId,
            path: referencePointer(i, 'routeId'),
            unresolvedId: op.routeId,
          });
        }
        break;
      }
      case 'ADD_TRAFFIC_SIGNAL': {
        if (!junctionIdSet.has(op.junctionId)) {
          errors.push({
            code: 'UNKNOWN_REFERENCE',
            opId: op.opId,
            path: referencePointer(i, 'junctionId'),
            unresolvedId: op.junctionId,
          });
        }
        break;
      }
      case 'REMOVE_TRAFFIC_SIGNAL': {
        if (!phasesByJunction.has(op.junctionId)) {
          errors.push({
            code: 'UNKNOWN_REFERENCE',
            opId: op.opId,
            path: referencePointer(i, 'junctionId'),
            unresolvedId: op.junctionId,
          });
        }
        break;
      }
    }
  });
  return errors;
}

// --- Property ---------------------------------------------------------------

describe('Feature: data-contracts', () => {
  it('Property 9: The Reference_Checker reports exactly the unresolved targets (Validates: Requirements 3.3, 3.4, 3.5)', () => {
    fc.assert(
      fc.property(caseArbitrary, ({ pool, operations, baseNetworkRevisionId, matchRevision }) => {
        const index = buildIndex(pool);
        const patchSet: PatchSet = {
          schemaVersion: '1.0.0',
          baseNetworkRevisionId,
          operations,
        };

        // Sanity: the generated documents are genuinely schema-valid, so the
        // checker is exercised on inputs matching its precondition.
        expect(parseContract('NetworkIdIndex', index).ok).toBe(true);
        expect(parseContract('PatchSet', patchSet).ok).toBe(true);

        const actual = checkPatchSetReferences(patchSet, index);
        const expected = referenceCheck(patchSet, index);

        // The checker returns exactly the independently computed error list,
        // element for element and in order (3.4, 3.5).
        expect(actual).toEqual(expected);

        if (!matchRevision) {
          // 3.3: exactly one NETWORK_REVISION_MISMATCH, no per-operation results.
          expect(actual).toEqual([
            {
              code: 'NETWORK_REVISION_MISMATCH',
              expected: index.networkRevisionId,
              actual: baseNetworkRevisionId,
            },
          ]);
        } else {
          // 3.4/3.5: every reported error is an UNKNOWN_REFERENCE.
          for (const err of actual) {
            expect(err.code).toBe('UNKNOWN_REFERENCE');
          }
        }
      }),
    );
  });
});
