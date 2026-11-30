// Property 42 (design "Correctness Properties"; Requirement 25.1):
// `operationTargetKey` names the target of an operation and nothing else. Two
// operations yield the same key exactly when they act on the same target:
//
//   - REVERSE_DIRECTION, SET_EDGE_DIRECTION  → same `edgeId`
//   - SET_SIGNAL_PHASE                       → same (`junctionId`, `phaseId`)
//   - UPSERT_TRANSIT_ROUTE, REMOVE_TRANSIT_ROUTE → same `routeId`
//
// The target-identity notion is re-derived here, independently of
// operationTargetKey's own `switch`, as a structural tuple (the group name and
// the target IDs in the order of 25.1). The test asserts:
//
//   1. Key equality is exactly target-identity equality: two keys are equal IFF
//      the two operations have equal reference targets (injective on distinct
//      targets, equal on same targets).
//   2. The key is a function of the target alone: it never depends on the
//      non-target fields `opId`, `direction`, `durationSeconds`, `stopIds`,
//      `name`, `headwayMinutes`, `expectedEdgeRevision` or `mode`.
//   3. Splitting the key on U+0000 recovers the group name followed by the
//      target IDs in the order of 25.1.
//
// Generators draw target IDs from a small shared pool so equal targets occur
// often, and draw every non-target field independently, so equal targets with
// differing non-target fields and differing targets with equal non-target
// fields both appear. The pairs mix same/different targets and
// same/different non-target fields.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { OPERATION_TARGET_KEY_SEPARATOR, operationTargetKey } from './operation-target.js';
import type { Operation } from './operations.js';

const SEP = OPERATION_TARGET_KEY_SEPARATOR;

// --- Small shared pools so equal targets recur often ----------------------

const EDGE_IDS = ['e1', 'e2', 'e3'] as const;
const JUNCTION_IDS = ['j1', 'j2', 'j3'] as const;
const PHASE_IDS = ['p0', 'p1', 'p2'] as const;
const ROUTE_IDS = ['r1', 'r2', 'r3'] as const;

// --- Independent reference target identity, re-derived from 25.1 ----------
//
// The reference target is a structural tuple describing what the operation
// changes, written here without calling operationTargetKey. Two operations have
// the same target exactly when these tuples are deep-equal.
type Target =
  | readonly ['edge', string]
  | readonly ['signal', string, string]
  | readonly ['route', string]
  | readonly ['signalProgram', string];

function referenceTarget(op: Operation): Target {
  switch (op.type) {
    case 'REVERSE_DIRECTION':
    case 'SET_EDGE_DIRECTION':
      return ['edge', op.edgeId];
    case 'SET_SIGNAL_PHASE':
      return ['signal', op.junctionId, op.phaseId];
    case 'UPSERT_TRANSIT_ROUTE':
    case 'REMOVE_TRANSIT_ROUTE':
      return ['route', op.routeId];
    case 'ADD_TRAFFIC_SIGNAL':
    case 'REMOVE_TRAFFIC_SIGNAL':
      return ['signalProgram', op.junctionId];
  }
}

function sameTarget(a: Operation, b: Operation): boolean {
  const ta = referenceTarget(a);
  const tb = referenceTarget(b);
  return ta.length === tb.length && ta.every((part, i) => part === tb[i]);
}

// --- Generators: target drawn from the shared pool, non-target fields -----
// --- drawn independently so they cannot leak into the key -----------------

const opIdArb: fc.Arbitrary<string> = fc.integer({ min: 0, max: 9 }).map((n) => `op-${String(n)}`);

const checksumArb: fc.Arbitrary<string | undefined> = fc.option(
  fc.constantFrom(`sha256:${'a'.repeat(64)}`, `sha256:${'b'.repeat(64)}`),
  { nil: undefined },
);

const reverseDirectionArb: fc.Arbitrary<Operation> = fc.record(
  {
    opId: opIdArb,
    type: fc.constant('REVERSE_DIRECTION' as const),
    edgeId: fc.constantFrom(...EDGE_IDS),
    expectedEdgeRevision: checksumArb,
  },
  { requiredKeys: ['opId', 'type', 'edgeId'] },
);

const setEdgeDirectionArb: fc.Arbitrary<Operation> = fc.record(
  {
    opId: opIdArb,
    type: fc.constant('SET_EDGE_DIRECTION' as const),
    edgeId: fc.constantFrom(...EDGE_IDS),
    direction: fc.constantFrom('ONE_WAY_FORWARD', 'ONE_WAY_REVERSE', 'TWO_WAY'),
    expectedEdgeRevision: checksumArb,
  },
  { requiredKeys: ['opId', 'type', 'edgeId', 'direction'] },
);

const setSignalPhaseArb: fc.Arbitrary<Operation> = fc.record({
  opId: opIdArb,
  type: fc.constant('SET_SIGNAL_PHASE' as const),
  junctionId: fc.constantFrom(...JUNCTION_IDS),
  phaseId: fc.constantFrom(...PHASE_IDS),
  durationSeconds: fc.integer({ min: 1, max: 300 }),
});

const upsertTransitRouteArb: fc.Arbitrary<Operation> = fc.record(
  {
    opId: opIdArb,
    type: fc.constant('UPSERT_TRANSIT_ROUTE' as const),
    routeId: fc.constantFrom(...ROUTE_IDS),
    name: fc.option(fc.constantFrom('A', 'B', 'C'), { nil: undefined }),
    mode: fc.constant('BUS' as const),
    stopIds: fc.uniqueArray(fc.constantFrom('s0', 's1', 's2', 's3'), {
      minLength: 2,
      maxLength: 4,
    }),
    headwayMinutes: fc.integer({ min: 1, max: 120 }),
  },
  { requiredKeys: ['opId', 'type', 'routeId', 'mode', 'stopIds', 'headwayMinutes'] },
);

const removeTransitRouteArb: fc.Arbitrary<Operation> = fc.record({
  opId: opIdArb,
  type: fc.constant('REMOVE_TRANSIT_ROUTE' as const),
  routeId: fc.constantFrom(...ROUTE_IDS),
});

/** Any of the five operation shapes, with targets from the shared pools. */
const operationArb: fc.Arbitrary<Operation> = fc.oneof(
  reverseDirectionArb,
  setEdgeDirectionArb,
  setSignalPhaseArb,
  upsertTransitRouteArb,
  removeTransitRouteArb,
);

describe('Feature: data-contracts', () => {
  it('Property 42: Operation target keys identify the target and nothing else (TS) (Validates: Requirements 25.1)', () => {
    fc.assert(
      fc.property(operationArb, operationArb, (a, b) => {
        const keyA = operationTargetKey(a);
        const keyB = operationTargetKey(b);

        // (1) & (2): key equality is exactly target-identity equality. Since
        // targets are drawn from a shared pool and every non-target field is
        // drawn independently, this covers equal targets with differing
        // non-target fields (key must still match) and differing targets with
        // equal non-target fields (key must still differ).
        expect(keyA === keyB).toBe(sameTarget(a, b));

        // (3): the key splits on U+0000 into the group name followed by the
        // target IDs, in the order of 25.1.
        expect(keyA.split(SEP)).toEqual(referenceTarget(a).map(String));
      }),
    );
  });
});
