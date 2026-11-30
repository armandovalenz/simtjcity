// The Reference_Checker (Requirement 3; design "network/reference-checker.ts").
// A pure function that resolves the targets of a patch set's operations against
// the `NetworkIdIndex` of one network revision, so an operation can only name an
// element that exists in that exact revision. Shared by the 2D editor, the
// approval endpoint and the planning agent (G1).
//
// It is NOT a schema: the `PatchSet` schema already rejects a malformed document
// (3.1, RF-01, RF-02). This function assumes a parsed, schema-valid patch set and
// index, and answers only the cross-document question "does every target exist in
// this revision?".
//
// Behaviour:
// - On a revision mismatch the function returns exactly one
//   `NETWORK_REVISION_MISMATCH` error and no per-operation results (3.3).
// - Otherwise it walks the operations in order and, within one operation, in
//   field order (design), emitting one `UNKNOWN_REFERENCE` per unresolved target
//   with the operation's `opId`, the unresolved ID and the JSON Pointer `path`
//   of the field that did not resolve (3.4).
// - When every target resolves, the error list is empty (3.5).
//
// The walk order and the per-field order are fixed so the TS and Python
// implementations return byte-identical error lists for the same inputs, which
// the 3.6 parity property depends on. Pure: no I/O, no clock, no environment.

import type { NetworkIdIndex } from './network-revision.js';
import type { Operation } from '../scenario/operations.js';
import type { PatchSet } from '../scenario/patch-set.js';

/**
 * A reference resolution error (Requirement 3). Either the patch set targets the
 * wrong network revision, or one operation names an ID absent from the index.
 */
export type ReferenceError =
  | {
      readonly code: 'NETWORK_REVISION_MISMATCH';
      readonly expected: string;
      readonly actual: string;
    }
  | {
      readonly code: 'UNKNOWN_REFERENCE';
      readonly opId: string;
      readonly path: string;
      readonly unresolvedId: string;
    };

/** JSON Pointer of a field of operation `index`, with later segments appended. */
function operationPointer(index: number, ...segments: (string | number)[]): string {
  const parts = ['operations', index, ...segments].map(String);
  return `/${parts.join('/')}`;
}

/**
 * Resolves the targets of one operation against the index, pushing one
 * `UNKNOWN_REFERENCE` per unresolved target into `errors`, in field order
 * (design):
 *
 * - direction ops (`REVERSE_DIRECTION`, `SET_EDGE_DIRECTION`): `edgeId` ∈ `edgeIds`.
 * - `SET_SIGNAL_PHASE`: `junctionId` ∈ the signalized junctions, then `phaseId` ∈
 *   that junction's `phaseIds`. A junction that exists but has no signal program
 *   is unresolved (there is no entry in `signalizedJunctionIds`), and its
 *   `phaseId` is then not checked, because there is no phase list to check against.
 * - `UPSERT_TRANSIT_ROUTE`: each `stopIds[k]` ∈ `transitStopIds`, in order. A new
 *   `routeId` is allowed, because this is an upsert.
 * - `REMOVE_TRANSIT_ROUTE`: `routeId` ∈ `transitRouteIds`.
 * - `ADD_TRAFFIC_SIGNAL`: `junctionId` ∈ `junctionIds`. Whether the junction already
 *   has a signal is a scenario-engine rule, not checked here (DC-54).
 * - `REMOVE_TRAFFIC_SIGNAL`: `junctionId` ∈ the signalized junctions.
 */
function checkOperation(
  operation: Operation,
  index: number,
  edgeIds: ReadonlySet<string>,
  phaseIdsByJunction: ReadonlyMap<string, ReadonlySet<string>>,
  transitStopIds: ReadonlySet<string>,
  transitRouteIds: ReadonlySet<string>,
  junctionIds: ReadonlySet<string>,
  errors: ReferenceError[],
): void {
  switch (operation.type) {
    case 'REVERSE_DIRECTION':
    case 'SET_EDGE_DIRECTION': {
      if (!edgeIds.has(operation.edgeId)) {
        errors.push({
          code: 'UNKNOWN_REFERENCE',
          opId: operation.opId,
          path: operationPointer(index, 'edgeId'),
          unresolvedId: operation.edgeId,
        });
      }
      return;
    }
    case 'SET_SIGNAL_PHASE': {
      const phaseIds = phaseIdsByJunction.get(operation.junctionId);
      if (phaseIds === undefined) {
        // The junction is not a signalized junction of this revision (it may not
        // exist at all, or exist without a signal). Report the junction and do
        // not check the phase: there is no phase list to resolve it against.
        errors.push({
          code: 'UNKNOWN_REFERENCE',
          opId: operation.opId,
          path: operationPointer(index, 'junctionId'),
          unresolvedId: operation.junctionId,
        });
        return;
      }
      if (!phaseIds.has(operation.phaseId)) {
        errors.push({
          code: 'UNKNOWN_REFERENCE',
          opId: operation.opId,
          path: operationPointer(index, 'phaseId'),
          unresolvedId: operation.phaseId,
        });
      }
      return;
    }
    case 'UPSERT_TRANSIT_ROUTE': {
      // Upsert: `routeId` may be new, so only the stops are resolved, in order.
      operation.stopIds.forEach((stopId, stopIndex) => {
        if (!transitStopIds.has(stopId)) {
          errors.push({
            code: 'UNKNOWN_REFERENCE',
            opId: operation.opId,
            path: operationPointer(index, 'stopIds', stopIndex),
            unresolvedId: stopId,
          });
        }
      });
      return;
    }
    case 'REMOVE_TRANSIT_ROUTE': {
      if (!transitRouteIds.has(operation.routeId)) {
        errors.push({
          code: 'UNKNOWN_REFERENCE',
          opId: operation.opId,
          path: operationPointer(index, 'routeId'),
          unresolvedId: operation.routeId,
        });
      }
      return;
    }
    case 'ADD_TRAFFIC_SIGNAL': {
      // The junction must exist. That it has no signal yet is checked by scenario-engine.
      if (!junctionIds.has(operation.junctionId)) {
        errors.push({
          code: 'UNKNOWN_REFERENCE',
          opId: operation.opId,
          path: operationPointer(index, 'junctionId'),
          unresolvedId: operation.junctionId,
        });
      }
      return;
    }
    case 'REMOVE_TRAFFIC_SIGNAL': {
      if (!phaseIdsByJunction.has(operation.junctionId)) {
        errors.push({
          code: 'UNKNOWN_REFERENCE',
          opId: operation.opId,
          path: operationPointer(index, 'junctionId'),
          unresolvedId: operation.junctionId,
        });
      }
      return;
    }
    default: {
      // Exhaustive: every member of the operation union is handled above.
      operation satisfies never;
      throw new TypeError('unknown operation type');
    }
  }
}

/**
 * Resolves every operation target of `patchSet` against `index` (Requirement 3).
 *
 * When `patchSet.baseNetworkRevisionId` differs from `index.networkRevisionId`,
 * the result is a single `NETWORK_REVISION_MISMATCH` with `expected` set to the
 * index's revision and `actual` set to the patch set's base revision, and no
 * per-operation results (3.3). Otherwise the operations are walked in order and
 * each unresolved target produces one `UNKNOWN_REFERENCE` with the `opId`, the
 * unresolved ID and the JSON Pointer `path` of the field (3.4). An empty list
 * means every target resolves (3.5).
 *
 * Pure: no I/O, no clock, no environment.
 */
export function checkPatchSetReferences(
  patchSet: PatchSet,
  index: NetworkIdIndex,
): ReferenceError[] {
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
  const phaseIdsByJunction = new Map<string, ReadonlySet<string>>(
    index.signalizedJunctionIds.map((signal) => [signal.junctionId, new Set(signal.phaseIds)]),
  );
  const transitStopIds = new Set(index.transitStopIds);
  const transitRouteIds = new Set(index.transitRouteIds);
  const junctionIds = new Set(index.junctionIds);

  const errors: ReferenceError[] = [];
  patchSet.operations.forEach((operation, operationIndex) => {
    checkOperation(
      operation,
      operationIndex,
      edgeIds,
      phaseIdsByJunction,
      transitStopIds,
      transitRouteIds,
      junctionIds,
      errors,
    );
  });
  return errors;
}
