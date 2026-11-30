// The `PatchSet` Contract (Requirements 3.1, 4.5–4.8; design RF-01, RF-02). The
// whole change document of a scenario version: a `baseNetworkRevisionId` and 0
// to MAX_OPERATIONS_PER_PATCH_SET operations (4.5). Every `edgeId`, `junctionId`,
// `routeId` and stop ID in the operations is scoped to `baseNetworkRevisionId`
// (3.1); resolving those targets against a network revision is the
// Reference_Checker's job (Requirement 3), not this schema's.
//
// Refinements:
// - RF-01 (4.6): no two operations share an `opId`. Reported as DUPLICATE at
//   `/operations/{j}/opId` of the second occurrence.
// - RF-02 (4.8, 25.2): no two operations share an Operation_Target_Key — at most
//   one direction op per `edgeId`, one `SET_SIGNAL_PHASE` per (`junctionId`,
//   `phaseId`), one transit op per `routeId`, one signal add/remove per `junctionId`. Reported at `/operations/{j}` of
//   the second occurrence with top code CONFLICTING_OPERATIONS. The refinement
//   calls the exported `operationTargetKey`, so the conflict rule and the merge
//   rule use one definition and cannot diverge.

import { z } from 'zod';
import { boundedArray } from '../primitives/bounded.js';
import { ID_SCHEMAS } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { OperationSchema } from './operations.js';
import { operationTargetKey } from './operation-target.js';

const PatchSetBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('PatchSet'),
  baseNetworkRevisionId: ID_SCHEMAS.net,
  operations: boundedArray(OperationSchema, 'MAX_OPERATIONS_PER_PATCH_SET'),
});

/**
 * The `PatchSet` Contract (4.5): `schemaVersion`, `baseNetworkRevisionId` and
 * `operations`, with RF-01 (unique `opId`) and RF-02 (no shared
 * Operation_Target_Key) applied in that order. The two checks walk the
 * operations once each; a defect in a nested operation shape is reported by the
 * base schema before these refinements run.
 */
export const PatchSetSchema = PatchSetBaseSchema.superRefine((value, ctx) => {
  // RF-01 (4.6): unique opId, reported at the second occurrence.
  const seenOpIds = new Set<string>();
  value.operations.forEach((op, index) => {
    if (seenOpIds.has(op.opId)) {
      addRefinementIssue(
        ctx,
        ['operations', index, 'opId'],
        { fieldCode: 'DUPLICATE' },
        'This operation ID duplicates an earlier operation.',
      );
    } else {
      seenOpIds.add(op.opId);
    }
  });

  // RF-02 (4.8, 25.2): no two operations share an Operation_Target_Key. The top
  // code CONFLICTING_OPERATIONS becomes the ErrorEnvelope code.
  const seenTargets = new Set<string>();
  value.operations.forEach((op, index) => {
    const key = operationTargetKey(op);
    if (seenTargets.has(key)) {
      addRefinementIssue(
        ctx,
        ['operations', index],
        { fieldCode: 'INVARIANT_VIOLATED', topCode: 'CONFLICTING_OPERATIONS' },
        'This operation conflicts with an earlier operation on the same target.',
      );
    } else {
      seenTargets.add(key);
    }
  });
});

export type PatchSet = z.infer<typeof PatchSetSchema>;
