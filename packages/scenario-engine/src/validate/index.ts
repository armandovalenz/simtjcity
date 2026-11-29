// validatePatchSet (10.1 to 10.12): the mechanical gate shared by the editor, the Version_Service
// and the Approval_Endpoint. Pure and total: it never throws for bad input.
import type { NetworkContext } from '../network-context.js';
import { applyPatchSet, baseEffectiveNetwork } from '../effective-network.js';
import type { ValidationIssue, ValidationResult } from './issue.js';
import { finalizeIssues } from './order.js';
import { referenceStep } from './references.js';
import { schemaStep } from './schema.js';
import { signalIssues } from './signals.js';
import { targetStep } from './targets.js';
import { topologyIssues } from './topology.js';
import { transitIssues } from './transit.js';
import { warningIssues } from './warnings.js';

export type { ValidationIssue, ValidationResult } from './issue.js';

export function validatePatchSet(
  patchSet: unknown,
  networkContext: NetworkContext,
): ValidationResult {
  const schema = schemaStep(patchSet);
  if (!schema.ok) return finalizeIssues(schema.issues);

  const references = referenceStep(schema.patchSet, networkContext);
  if (references.mismatch !== undefined) return finalizeIssues([references.mismatch]);

  // Steps 5 to 8 need resolved IDs and valid targets, so any earlier issue ends the run (10.12).
  const early: ValidationIssue[] = targetStep(schema.patchSet, networkContext, references);
  if (early.length > 0) return finalizeIssues(early);

  const effective = applyPatchSet(networkContext, schema.patchSet);
  return finalizeIssues([
    ...signalIssues(schema.patchSet, effective, baseEffectiveNetwork(networkContext)),
    ...topologyIssues(networkContext, effective),
    ...transitIssues(schema.patchSet, networkContext, effective),
    ...warningIssues(schema.patchSet),
  ]);
}
