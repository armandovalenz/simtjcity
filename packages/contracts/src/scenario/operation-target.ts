// Operation target key and candidate merge (Requirement 25; design RF-02,
// "operationTargetKey / mergeCandidateOperations"). Two pure functions shared by
// the approval endpoint, the 2D editor and the planning agent (G1):
//
// - `operationTargetKey(operation)`: the string naming what an operation
//   changes — the edge, the junction signal phase, or the transit route (25.1).
//   The `PatchSet` conflict refinement RF-02 calls it, so the conflict rule
//   (4.8, 25.2) and the merge rule (25.3) can never diverge.
// - `mergeCandidateOperations(sourceOperations, candidateOperations)`: the source
//   operations whose target key is absent from the candidate operations, in
//   source order, followed by every candidate operation in candidate order
//   (25.3). It returns the same operation objects in a new array, unchanged
//   (25.4), and performs no I/O, reads no clock and reads no environment.
//
// `operationTargetKey` throws a `TypeError` for an operation whose `type` is not
// one of the seven known types, WITHOUT including the operation in the message
// (so a rejected input value never leaks). The Python twin `operation_target.py`
// raises `ValueError` for the same case.

import type { Operation } from './operations.js';

/** The character joining the parts of an Operation_Target_Key: U+0000 (25.1). */
export const OPERATION_TARGET_KEY_SEPARATOR = '\u0000';

/**
 * The Operation_Target_Key of one operation (25.1):
 * - `REVERSE_DIRECTION`, `SET_EDGE_DIRECTION` → `edge`, `edgeId`
 * - `SET_SIGNAL_PHASE` → `signal`, `junctionId`, `phaseId`
 * - `UPSERT_TRANSIT_ROUTE`, `REMOVE_TRANSIT_ROUTE` → `route`, `routeId`
 * - `ADD_TRAFFIC_SIGNAL`, `REMOVE_TRAFFIC_SIGNAL` → `signalProgram`, `junctionId` (DC-54)
 *
 * The parts are joined by U+0000, which cannot appear in a SUMO ID, so the join
 * is unambiguous. An unknown `type` throws a `TypeError` whose message does not
 * include the operation.
 */
export function operationTargetKey(operation: Operation): string {
  const sep = OPERATION_TARGET_KEY_SEPARATOR;
  switch (operation.type) {
    case 'REVERSE_DIRECTION':
    case 'SET_EDGE_DIRECTION':
      return `edge${sep}${operation.edgeId}`;
    case 'SET_SIGNAL_PHASE':
      return `signal${sep}${operation.junctionId}${sep}${operation.phaseId}`;
    case 'UPSERT_TRANSIT_ROUTE':
    case 'REMOVE_TRANSIT_ROUTE':
      return `route${sep}${operation.routeId}`;
    case 'ADD_TRAFFIC_SIGNAL':
    case 'REMOVE_TRAFFIC_SIGNAL':
      return `signalProgram${sep}${operation.junctionId}`;
    default: {
      // Exhaustive: every member of the discriminated union is handled above.
      // The `never` assignment makes an unhandled type a compile error. An
      // unknown type at runtime is a programmer error; the message names no value.
      operation satisfies never;
      throw new TypeError('unknown operation type');
    }
  }
}

/**
 * Merges an approved candidate's operations into a source version's operations
 * (25.3): the source operations whose Operation_Target_Key is absent from the
 * candidate operations, in source order, followed by every candidate operation
 * in candidate order. Each operation object is returned unchanged, including its
 * `opId` (25.4); the result is a new array referencing the same objects.
 *
 * The function is pure: no I/O, no clock, no environment (25.4). The resulting
 * list may still be rejected by the `PatchSet` schema when it exceeds
 * `MAX_OPERATIONS_PER_PATCH_SET` or repeats an `opId` (25.5), which is the
 * caller's concern.
 */
export function mergeCandidateOperations(
  sourceOperations: readonly Operation[],
  candidateOperations: readonly Operation[],
): Operation[] {
  const candidateKeys = new Set<string>();
  for (const op of candidateOperations) candidateKeys.add(operationTargetKey(op));
  const kept = sourceOperations.filter((op) => !candidateKeys.has(operationTargetKey(op)));
  return [...kept, ...candidateOperations];
}
